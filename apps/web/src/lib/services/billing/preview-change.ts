import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import {
  PLAN_NAMES,
  FEATURE_CATALOG,
  Feature,
  PLAYER_PROFILES_TIER,
  PLAN_CHANGE_COPY,
  SubscriptionTier,
  buildBill,
  planChangeKind,
  takesEffect,
  tierRank,
  type BillLine,
  type BillingOwnerType,
  type ChangeFacts,
  type ChangeKind,
  type FeatureCatalogEntry,
  type PlanSelection,
} from '@baseball/shared';
import { isStripeTeamTier } from '@/lib/billing/stripe/config';
import { coveringPayer } from '@/lib/billing/format';
import { leaguePlanOf, stripePlanChangesBlocked } from '@/lib/billing/plan-offers';
import { reportError } from '@/lib/errors/report-error';
import { CORE_INCLUDED } from '@/lib/pricing/pricing-plans';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '../result';
import type { BillingOwner } from './authorize';
import {
  REVIEW_ERROR_AREA,
  hasOrganizationHomePage,
  loadChangeFacts,
  loadTeamLeagueFacts,
  countBrandingSponsorTeams,
} from './change-facts';
import { NOT_TEAM_LEVEL, keptFeatures, type LeagueFeatures } from './kept-features';
import {
  COUNTING_STATUSES,
  loadBilling,
  readOrganizationLeagueIds,
  type BillingPageData,
  type CoveringPlan,
} from './load-billing';

export interface ReviewLine {
  feature: Feature;
  label: string;
  text: string;
  data: string | null;
}

export interface PlanChangeReviewData {
  owner: BillingOwner;
  /** Platform admins may read the review, not act on it. */
  readOnly: boolean;
  from: PlanSelection;
  to: PlanSelection;
  kind: Exclude<ChangeKind, 'none'> | 'use_league_plan';
  /** `by_us`: no payment or paid period we know of sets the day (a hand-set plan, or a trial ended early). */
  takesEffect: 'on_payment' | 'period_end' | 'now' | 'by_us';
  gains: ReviewLine[];
  losses: ReviewLine[];
  keeps: string[];
  /** An organization's leagues and teams that change (at most 10 named), and its teams on other plans that don't. */
  affected: { names: string[]; total: number; unaffected: number };
  playersLosing: PlayersLosing | null;
  /** The customer's teams stop getting Player Pro, even when no player loses it today. */
  playerProfilesEnd: boolean;
  /** Whose plan, other than the team's own, gives its players Player Pro whatever it changes to. */
  playerProfilesFrom: string | null;
  /** The bill after the change; null when a price it needs isn't set, for a hand-set plan, or when the change can't be made. */
  bill: { lines: BillLine[]; totalCents: number } | null;
  /**
   * Who pays for the league plan that covers the team, or that its own record
   * holds it back from: the league or its organization. A tournament that
   * covers the team is named here too.
   */
  leaguePlan: string | null;
  /** The plan is a trial, so nothing has been paid for it. */
  onTrial: boolean;
  /** The plan was set by hand, so its price and what has been paid aren't known here. */
  isManaged: boolean;
  /** The plan of its league, or from its tournament, a team goes to when its own plan ends; null when that is Free, and for every other change. */
  fallback: CoveringPlan | null;
  /** Why this change can't be made; the lists are then empty. */
  unavailable: string | null;
  /**
   * For switching to the league plan: what the coach is shown, as a code the
   * switch must be sent back with. The switch works the review out again and
   * refuses when the code differs, so it never does what wasn't shown.
   */
  confirmation: string | null;
  /** Stripe action is available for the reviewed monthly team plan. */
  stripeAction?: true;
}

/**
 * Players who lose Player Pro. A change made later (at the end of the paid
 * period, or by InningLink) leaves them their grace from then; one made now
 * leaves each what the hourly stamp has recorded, so a player covered for
 * less than an hour loses it right away.
 */
export type PlayersLosing =
  | { timing: 'later'; count: number; graceDays: number }
  | {
      timing: 'now';
      count: number;
      rightAway: number;
      /** When the grace of those who have some ends, earliest and latest; null when nobody has any. */
      graceUntil: { earliest: string; latest: string } | null;
    };

const reviewInputSchema = z.object({
  type: z.enum(['team', 'organization']),
  id: z.string().uuid(),
  plan: z.nativeEnum(SubscriptionTier),
  period: z.enum(['monthly', 'yearly']),
  players: z.boolean(),
});

/** What preview_plan_change answers. Anything else is a failure, not an empty review. */
const previewSchema = z.object({
  refusal: z.object({ hint: z.string(), detail: z.string().nullable() }).nullable(),
  changes: z.array(
    z.object({
      entity_type: z.enum(['organization', 'league', 'team']),
      entity_id: z.string(),
      name: z.string(),
      tier_before: z.string(),
      tier_after: z.string(),
      gained: z.array(z.string()),
      lost: z.array(z.string()),
    }),
  ),
  kept: z.array(z.string()),
  players_losing: z.number(),
  players_losing_now: z.number(),
  players_in_grace: z.number(),
  grace_until_earliest: z.string().nullable(),
  grace_until_latest: z.string().nullable(),
  /** The players the chosen plan itself would cover on the teams its bill counts. */
  players_billed: z.number(),
});

type Preview = z.infer<typeof previewSchema>;
type EntityChange = Preview['changes'][number];
type Direction = 'gained' | 'lost';

const MAX_NAMED = 10;

const NOBODY = { names: [], total: 0, unaffected: 0 };

/** The team's own Free record a switch to the league plan closes, as the review read it. */
export interface HeldBackRecord {
  id: string;
  updatedAt: string;
}

/** What moving a team or organization to another plan does to it, with nothing changed. */
export async function loadPlanChangeReview(
  db: SupabaseClient,
  actorUserId: string,
  input: unknown,
): Promise<ServiceResult<PlanChangeReviewData>> {
  const result = await reviewPlanChange(db, actorUserId, input);
  return result.ok ? serviceOk(result.data.review) : result;
}

/** The review, and for a switch to the league plan the record it would close. */
export async function reviewPlanChange(
  db: SupabaseClient,
  actorUserId: string,
  input: unknown,
): Promise<ServiceResult<{ review: PlanChangeReviewData; heldBack: HeldBackRecord | null }>> {
  const parsed = reviewInputSchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { type, id, plan, period, players } = parsed.data;

  const billing = await loadBilling(db, actorUserId, { type, id });
  if (!billing.ok) return billing;
  const page = billing.data;

  // Player profiles are sold with one plan only, and never to a team another plan already gives them.
  const sellsProfiles = plan === PLAYER_PROFILES_TIER && page.playerProfilesFrom === undefined;
  const to: PlanSelection = { tier: plan, period, playerProfiles: players && sellsProfiles };
  const kind = reviewKind(page, { tier: plan, period, playerProfiles: players }, to);
  const timing = kind === 'none' ? null : reviewTiming(page, kind);
  if (kind === 'none' || timing === null) return serviceError('conflict', 'This is already the current plan.');

  const base = {
    owner: page.owner,
    readOnly: page.readOnly,
    from: page.current,
    to,
    kind,
    takesEffect: timing,
    leaguePlan: leagueState(page)?.by ?? null,
    playerProfilesFrom: page.playerProfilesFrom ?? null,
    onTrial: page.state.kind === 'trial',
    isManaged: page.state.kind === 'managed',
    fallback: kind === 'cancel' ? fallbackPlan(page) : null,
  };
  const unavailable = (reason: string): ServiceResult<{ review: PlanChangeReviewData; heldBack: null }> =>
    serviceOk({
      review: {
        ...base,
        gains: [],
        losses: [],
        keeps: [],
        affected: NOBODY,
        playersLosing: null,
        playerProfilesEnd: false,
        bill: null,
        unavailable: reason,
        confirmation: null,
      },
      heldBack: null,
    });

  const blocked = kind === 'use_league_plan' ? null : blockedByLeague(page, to);
  if (blocked) return unavailable(blocked);
  if (stripePlanChangesBlocked(page)) {
    return unavailable(page.stripe?.cancelAtPeriodEnd || page.stripe?.scheduleActive || page.stripe?.scheduledPlan
      ? 'Remove the scheduled change on Billing before reviewing another plan.'
      : 'Resolve the existing Stripe subscription on Billing before selecting another plan.');
  }

  try {
    // Read before the preview, so a record changed after it shows as changed.
    const heldBack = kind === 'use_league_plan' ? await readHeldBackRecord(db, page.owner.id) : null;
    if (kind === 'use_league_plan' && heldBack === null) return unavailable(NO_FREE_RECORD);
    const preview = await readPreview(db, page.owner, to);
    if (preview.refusal) return unavailable(refusalSentence(preview.refusal));
    const described = await describeChange(db, actorUserId, page, preview, timing);
    const stripeAction = page.stripe !== undefined && !page.readOnly &&
      to.period === 'monthly' && !to.playerProfiles && !base.isManaged &&
      (page.state.kind === 'stripe' || (!page.stripe.hasSubscription && kind === 'subscribe')) &&
      kind !== 'use_league_plan' && (isStripeTeamTier(to.tier) || (to.tier === SubscriptionTier.FREE && kind === 'cancel'));
    const confirmation = heldBack ? confirmationCode(heldBack, described) : stripeAction
      ? createHash('sha256').update(JSON.stringify({
          owner: page.owner.id, from: base.from, to, kind, timing,
          gains: described.gains.map((line) => line.feature),
          losses: described.losses.map((line) => line.feature),
          keeps: described.keeps, fallback: base.fallback, price: page.prices,
          playersLosing: described.playersLosing?.count ?? 0,
        })).digest('hex')
      : null;
    return serviceOk({
      review: {
        ...base,
        ...described,
        // Prices set by hand vary, and so may the price of what replaces them.
        bill: base.isManaged ? null : buildBill(page.owner.type, to, page.teams.counted, preview.players_billed, page.prices),
        unavailable: null,
        confirmation,
        ...(stripeAction && { stripeAction: true as const }),
      },
      heldBack,
    });
  } catch (error) {
    reportError(REVIEW_ERROR_AREA, error, { userId: actorUserId, details: { type, id, plan, period, players } });
    return serviceError('failed', 'Something went wrong. Please try again.');
  }
}

const NO_FREE_RECORD = "There's no Free plan of your own holding your team back. Reload the page to see your plan.";

/** The team's own open Free record, which holds it back from its league's plan; null when there is none. */
async function readHeldBackRecord(db: SupabaseClient, teamId: string): Promise<HeldBackRecord | null> {
  const { data, error } = await db
    .from('subscriptions')
    .select('id, tier, updated_at')
    .eq('entity_type', 'team')
    .eq('team_id', teamId)
    .in('status', COUNTING_STATUSES)
    .maybeSingle();
  if (error) throw error;
  const record = data as { id: string; tier: string; updated_at: string } | null;
  return record?.tier === SubscriptionTier.FREE ? { id: record.id, updatedAt: record.updated_at } : null;
}

/**
 * A code for what the coach is shown: the record and every effect listed.
 * Grace end dates are left out, since the hourly stamp moves them on.
 */
function confirmationCode(
  record: HeldBackRecord,
  described: Pick<PlanChangeReviewData, 'gains' | 'losses' | 'keeps' | 'playersLosing' | 'playerProfilesEnd'>,
): string {
  const { playersLosing } = described;
  const shown = {
    record,
    gains: described.gains.map((line) => line.feature),
    losses: described.losses.map((line) => line.feature),
    keeps: described.keeps,
    playersLosing: playersLosing && {
      count: playersLosing.count,
      rightAway: playersLosing.timing === 'now' ? playersLosing.rightAway : null,
    },
    playerProfilesEnd: described.playerProfilesEnd,
  };
  return createHash('sha256').update(JSON.stringify(shown)).digest('hex');
}

/**
 * Which change this is for the customer. A team held back by its own Free record
 * gives that up for its league's plan. A covered team and a trial have paid
 * for nothing yet, so buying any plan is a first purchase. `asked` is what the
 * link says and `to` what can be sold: asking for the current plan is no change,
 * even when its player profiles aren't for sale because another plan gives them.
 */
function reviewKind(page: BillingPageData, asked: PlanSelection, to: PlanSelection): PlanChangeReviewData['kind'] | 'none' {
  const { state, current } = page;
  const buying = to.tier !== SubscriptionTier.FREE;
  if (state.kind === 'held_back' && state.canUseLeaguePlan && !buying) return 'use_league_plan';
  if (state.kind === 'trial' && buying) return 'subscribe';
  if (planChangeKind(current, asked) === 'none') return 'none';

  const kind = planChangeKind(current, to);
  return kind !== 'none' && state.kind === 'covered' && buying ? 'subscribe' : kind;
}

/** Nothing ends a trial or changes a hand-set plan by itself, and no paid period is on record for either. */
function reviewTiming({ state }: BillingPageData, kind: PlanChangeReviewData['kind']): PlanChangeReviewData['takesEffect'] | null {
  if (kind === 'use_league_plan') return 'now';
  if (state.kind === 'managed' || (state.kind === 'trial' && kind === 'cancel')) return 'by_us';
  return takesEffect(kind);
}

function leagueState({ state }: BillingPageData): Extract<BillingPageData['state'], { kind: 'covered' | 'held_back' }> | null {
  return state.kind === 'covered' || state.kind === 'held_back' ? state : null;
}

function fallbackPlan({ state }: BillingPageData): CoveringPlan | null {
  return ((state.kind === 'managed' || state.kind === 'trial' || state.kind === 'stripe') && state.fallback) || null;
}

/**
 * Why a team given a plan by its league, or by its tournament, can't make this
 * change, or null. It is never sold a plan that already matches or beats,
 * whatever plan of its own it has. Ending its own plan is fine, except one that holds it back: a paid
 * record like that is InningLink's to end (`applyLeaguePlan` ends only a Free one).
 */
function blockedByLeague({ current, state }: BillingPageData, to: PlanSelection): string | null {
  const leaguePlan = leaguePlanOf(state);
  if (!leaguePlan) return null;
  if (to.tier === SubscriptionTier.FREE && state.kind !== 'covered') {
    return state.kind === 'held_back'
      ? `Your team's ${PLAN_NAMES[current.tier]} plan is managed by InningLink. Contact us to switch to ${leaguePlan.by}'s plan.`
      : null;
  }
  // Dropping player profiles from a plan set by hand buys nothing.
  if (state.kind === 'managed' && onlyDropsPlayerProfiles(current, to)) return null;

  const difference = tierRank(to.tier) - tierRank(leaguePlan.tier);
  if (difference > 0) return null;
  const given = `${coveringPayer(leaguePlan)} already gives you ${PLAN_NAMES[leaguePlan.tier]}.`;
  return difference < 0 ? `${given} ${PLAN_NAMES[to.tier]} would give you less.` : given;
}

function onlyDropsPlayerProfiles(from: PlanSelection, to: PlanSelection): boolean {
  return from.tier === to.tier && from.period === to.period && from.playerProfiles && !to.playerProfiles;
}

function refusalSentence(refusal: NonNullable<Preview['refusal']>): string {
  if (refusal.hint === 'leagues_have_paid_plans') {
    return refusal.detail
      ? `End these leagues' own plans first: ${refusal.detail}.`
      : "End your leagues' own plans first.";
  }
  if (refusal.hint === 'organization_plan_required') {
    return 'The organization needs a paid plan first, before one of its leagues can have its own.';
  }
  return "This change can't be made here. Contact us and we'll help.";
}

async function readPreview(db: SupabaseClient, owner: BillingOwner, to: PlanSelection): Promise<Preview> {
  const { data, error } = await db.rpc('preview_plan_change', {
    p_entity_type: owner.type,
    p_entity_id: owner.id,
    p_tier: to.tier,
    p_player_pro: to.playerProfiles,
  });
  if (error) throw error;
  return previewSchema.parse(data);
}

async function describeChange(
  db: SupabaseClient,
  actorUserId: string,
  page: BillingPageData,
  preview: Preview,
  timing: PlanChangeReviewData['takesEffect'],
): Promise<
  Pick<PlanChangeReviewData, 'gains' | 'losses' | 'keeps' | 'affected' | 'playersLosing' | 'playerProfilesEnd'>
> {
  const { owner } = page;
  const [gained, lost] = await changedFeatures(db, owner, preview.changes);

  const [counts, { kept, leagues }] = await Promise.all([
    loadChangeFacts(db, actorUserId, owner.type, (feature) =>
      preview.changes.flatMap((row) => (row.entity_type === 'team' && row.lost.includes(feature) ? [row.entity_id] : [])),
    ),
    keptFeatures(db, page, { gained: gained.features, lost: lost.features, overridden: preview.kept }),
  ]);
  const changed = new Set([...gained.features, ...lost.features]);
  const leagueFacts = await loadLeagueFacts(db, page, preview.changes, { changed, kept, leagues });
  const { leagueLinks } = leagueFacts;
  const lossFacts: ChangeFacts = { ...counts, ...lost.facts, ...leagueFacts };
  const gainFacts: ChangeFacts = { ...gained.facts, ...leagueFacts };
  const playersLosing = losingPlayers(page, preview, timing);

  // Catalog order. League management is only its league's links to a team, so nothing to one in no league.
  const entriesOf = (features: ReadonlySet<string>): FeatureCatalogEntry[] =>
    catalogEntries(owner.type, features).filter(
      ({ key }) => owner.type !== 'team' || key !== Feature.LEAGUE_MANAGEMENT || leagueLinks !== undefined,
    );

  return {
    gains: entriesOf(gained.features).map(({ key, label, description }) => ({
      feature: key,
      label,
      text: PLAN_CHANGE_COPY[key].gain?.(owner.type, gainFacts) ?? description,
      data: null,
    })),
    // Losing Player Pro is told by playersLosing: who loses it, and when.
    losses: entriesOf(lost.features)
      .filter(({ key }) => key !== Feature.PLAYER_PRO)
      .map(({ key, label }) => ({
        feature: key,
        label,
        text: PLAN_CHANGE_COPY[key].loss(owner.type, lossFacts),
        data: PLAN_CHANGE_COPY[key].data(lossFacts),
      })),
    keeps: [
      ...CORE_INCLUDED.map((item) => item.label),
      ...entriesOf(kept)
        .filter(({ key }) => !(key === Feature.PLAYER_PRO && playersLosing))
        .map(({ label }) => label),
    ],
    affected: owner.type === 'team' ? NOBODY : affectedByOrganization(page, preview.changes),
    playersLosing,
    playerProfilesEnd: lost.features.has(Feature.PLAYER_PRO),
  };
}

/** What the owner's leagues decide in its own lines, read only when one of those lines shows. */
async function loadLeagueFacts(
  db: SupabaseClient,
  { owner, leagueIds }: BillingPageData,
  changes: readonly EntityChange[],
  { changed, kept, leagues }: { changed: ReadonlySet<string>; kept: ReadonlySet<string>; leagues: LeagueFeatures },
): Promise<Pick<ChangeFacts, 'leagueLinks' | 'brandingSponsors' | 'brandingSponsorTeams'>> {
  const changesBranding = changed.has(Feature.CUSTOM_BRANDING);
  if (owner.type === 'team') {
    const showsLeagueLinks = changed.has(Feature.LEAGUE_MANAGEMENT) || kept.has(Feature.LEAGUE_MANAGEMENT);
    return changesBranding || showsLeagueLinks ? loadTeamLeagueFacts(db, owner.id, leagueIds ?? []) : {};
  }
  if (!changesBranding) return {};
  const teams = changes.filter(
    (row) => row.entity_type === 'team' && [...row.gained, ...row.lost].includes(Feature.CUSTOM_BRANDING),
  );
  const gaining = changes.filter((row) => row.entity_type === 'league' && row.gained.includes(Feature.LEAGUE_MANAGEMENT));
  const idsOf = (rows: readonly EntityChange[]): string[] => rows.map((row) => row.entity_id);
  return { brandingSponsorTeams: await countBrandingSponsorTeams(db, idsOf(teams), leagues, new Set(idsOf(gaining))) };
}

/**
 * Who loses Player Pro, and when. A change made now leaves each player what
 * the stamp already recorded; one made later, the grace of the plan that ends.
 * Throws when that grace isn't known: players must not be told a guess.
 */
function losingPlayers(
  { playerProGraceDays }: BillingPageData,
  preview: Preview,
  timing: PlanChangeReviewData['takesEffect'],
): PlanChangeReviewData['playersLosing'] {
  const count = preview.players_losing;
  if (count === 0) return null;
  if (timing === 'now') {
    const { players_losing_now: rightAway, grace_until_earliest: earliest, grace_until_latest: latest } = preview;
    const graceUntil = preview.players_in_grace > 0 && earliest && latest ? { earliest, latest } : null;
    return { timing: 'now', count, rightAway, graceUntil };
  }
  if (playerProGraceDays === null) throw new Error('No plan record gives a Player Pro grace period.');
  return { timing: 'later', count, graceDays: playerProGraceDays };
}

interface ChangedFeatures {
  features: ReadonlySet<string>;
  /** Where an organization's league management changes, when not everywhere. */
  facts?: Pick<ChangeFacts, 'leagueManagement' | 'someLeagues'>;
}

/** The features the customer gains and loses. */
async function changedFeatures(
  db: SupabaseClient,
  owner: BillingOwner,
  changes: readonly EntityChange[],
): Promise<[gained: ChangedFeatures, lost: ChangedFeatures]> {
  if (owner.type === 'team') {
    return [
      { features: new Set(changes.flatMap((row) => row.gained)) },
      { features: new Set(changes.flatMap((row) => row.lost)) },
    ];
  }
  const changesLeagueManagement = (type: EntityChange['entity_type']): boolean =>
    changes.some((row) => row.entity_type === type && [...row.gained, ...row.lost].includes(Feature.LEAGUE_MANAGEMENT));
  const [hasHomePage, leagues] = await Promise.all([
    changesLeagueManagement('organization') && hasOrganizationHomePage(db, owner.id),
    changesLeagueManagement('league') ? readOrganizationLeagueIds(db, owner.id) : [],
  ]);
  const reach = { hasHomePage, leagues: leagues.length };
  return [organizationChanges(changes, 'gained', reach), organizationChanges(changes, 'lost', reach)];
}

/**
 * Each feature from the rows of what the app checks it on: team-level features
 * from the teams (a league's own row changes nothing anyone sees), league
 * management from the leagues, their teams and, when it has a home page, the
 * organization, and the registration form from the organization.
 */
function organizationChanges(
  changes: readonly EntityChange[],
  direction: Direction,
  { hasHomePage, leagues }: { hasHomePage: boolean; leagues: number },
): ChangedFeatures {
  const featuresOf = (...types: Array<EntityChange['entity_type']>): string[] =>
    changes.filter((row) => types.includes(row.entity_type)).flatMap((row) => row[direction]);

  const features = new Set(featuresOf('team').filter((feature) => !NOT_TEAM_LEVEL.has(feature)));
  const ofOrganization = featuresOf('organization');
  if (ofOrganization.includes(Feature.CUSTOM_REGISTRATION_FORM)) features.add(Feature.CUSTOM_REGISTRATION_FORM);

  const inLeagues = featuresOf('league', 'team').includes(Feature.LEAGUE_MANAGEMENT);
  const onHomePage = hasHomePage && ofOrganization.includes(Feature.LEAGUE_MANAGEMENT);
  if (!inLeagues && !onHomePage) return { features };
  features.add(Feature.LEAGUE_MANAGEMENT);
  if (!inLeagues) return { features, facts: { leagueManagement: 'organization_home' } };

  // A league keeps it through a plan or an override of its own.
  const changed = changes.filter(
    (row) => row.entity_type === 'league' && row[direction].includes(Feature.LEAGUE_MANAGEMENT),
  ).length;
  return {
    features,
    facts: {
      leagueManagement: onHomePage ? undefined : 'leagues',
      someLeagues: changed > 0 && changed < leagues ? { changed, total: leagues } : undefined,
    },
  };
}

/** Catalog order, without what doesn't concern this kind of customer. */
function catalogEntries(ownerType: BillingOwnerType, features: ReadonlySet<string>): FeatureCatalogEntry[] {
  return FEATURE_CATALOG.filter(
    ({ key }) => features.has(key) && PLAN_CHANGE_COPY[key].appliesTo.includes(ownerType),
  );
}

function affectedByOrganization(
  page: BillingPageData,
  changes: readonly EntityChange[],
): PlanChangeReviewData['affected'] {
  const rows = changes.filter(
    (row) =>
      row.entity_type !== 'organization' &&
      (row.gained.length > 0 || row.lost.length > 0 || row.tier_before !== row.tier_after),
  );
  const changed = new Set(rows.map((row) => row.entity_id));
  return {
    names: rows.slice(0, MAX_NAMED).map((row) => row.name),
    total: rows.length,
    // A team off this bill can still change, through the add-on or a league on a lower plan of its own.
    unaffected: page.teams.list.filter((team) => !team.counted && !changed.has(team.id)).length,
  };
}

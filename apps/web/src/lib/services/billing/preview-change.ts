import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import {
  FEATURE_CATALOG,
  Feature,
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
import { PLAN_LABEL, coveringPayer } from '@/lib/billing/format';
import { leaguePlanOf } from '@/lib/billing/plan-offers';
import { reportError } from '@/lib/errors/report-error';
import { CORE_INCLUDED } from '@/lib/pricing/pricing-plans';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '../result';
import type { BillingOwner } from './authorize';
import { REVIEW_ERROR_AREA, hasOrganizationHomePage, loadChangeFacts } from './change-facts';
import { NOT_TEAM_LEVEL, keptFeatures } from './kept-features';
import { loadBilling, type BillingPageData, type CoveringPlan } from './load-billing';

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
  takesEffect: 'on_payment' | 'period_end' | 'now';
  gains: ReviewLine[];
  losses: ReviewLine[];
  keeps: string[];
  /** An organization's leagues and teams that change (at most 10 named), and its teams on other plans that don't. */
  affected: { names: string[]; total: number; unaffected: number };
  playersLosing: { count: number; graceDays: number } | null;
  /** The customer's teams stop getting Player Pro, even when no player loses it today. */
  playerProfilesEnd: boolean;
  /** Whose plan, other than the team's own, gives its players Player Pro whatever it changes to. */
  playerProfilesFrom: string | null;
  /** The bill after the change; null when a price it needs isn't set, or the change can't be made. */
  bill: { lines: BillLine[]; totalCents: number } | null;
  /** Who pays for the league plan that covers the team, or that its own record holds it back from: the league or its organization. */
  leaguePlan: string | null;
  /** The plan is a trial, so nothing has been paid for it. */
  onTrial: boolean;
  /** The league plan a team goes to when its own plan ends; null when that is Free, and for every other change. */
  fallback: CoveringPlan | null;
  /** Why this change can't be made; the lists are then empty. */
  unavailable: string | null;
}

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
});

type Preview = z.infer<typeof previewSchema>;
type EntityChange = Preview['changes'][number];
type Direction = 'gained' | 'lost';

const MAX_NAMED = 10;

const NOBODY = { names: [], total: 0, unaffected: 0 };

/** What moving a team or organization to another plan does to it, with nothing changed. */
export async function loadPlanChangeReview(
  db: SupabaseClient,
  actorUserId: string,
  input: unknown,
): Promise<ServiceResult<PlanChangeReviewData>> {
  const parsed = reviewInputSchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { type, id, plan, period, players } = parsed.data;

  const billing = await loadBilling(db, actorUserId, { type, id });
  if (!billing.ok) return billing;
  const page = billing.data;

  // Player profiles are sold with Pro only, and never to a team another plan already gives them.
  const sellsProfiles = plan === SubscriptionTier.PRO && page.playerProfilesFrom === undefined;
  const to: PlanSelection = { tier: plan, period, playerProfiles: players && sellsProfiles };
  const kind = reviewKind(page, to);
  const timing: PlanChangeReviewData['takesEffect'] | null = kind === 'use_league_plan' ? 'now' : takesEffect(kind);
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
    fallback: kind === 'cancel' ? fallbackPlan(page) : null,
  };
  const unavailable = (reason: string): ServiceResult<PlanChangeReviewData> =>
    serviceOk({
      ...base,
      gains: [],
      losses: [],
      keeps: [],
      affected: NOBODY,
      playersLosing: null,
      playerProfilesEnd: false,
      bill: null,
      unavailable: reason,
    });

  const blocked = kind === 'use_league_plan' ? null : blockedByLeague(page, to);
  if (blocked) return unavailable(blocked);

  try {
    const preview = await readPreview(db, page.owner, to);
    if (preview.refusal) return unavailable(refusalSentence(preview.refusal));
    return serviceOk({
      ...base,
      ...(await describeChange(db, actorUserId, page, preview)),
      bill: buildBill(to, page.teams.counted, page.players, page.prices),
      unavailable: null,
    });
  } catch (error) {
    reportError(REVIEW_ERROR_AREA, error, { userId: actorUserId, details: { type, id, plan, period, players } });
    return serviceError('failed', 'Something went wrong. Please try again.');
  }
}

/**
 * Which change this is for the customer. A team held back by its own Free record
 * gives that up for its league's plan. A covered team and a trial have paid
 * for nothing yet, so buying any plan is a first purchase.
 */
function reviewKind(page: BillingPageData, to: PlanSelection): PlanChangeReviewData['kind'] | 'none' {
  const { state, current } = page;
  const buying = to.tier !== SubscriptionTier.FREE;
  if (state.kind === 'held_back' && state.canUseLeaguePlan && !buying) return 'use_league_plan';
  if (state.kind === 'trial' && buying) return 'subscribe';

  const kind = planChangeKind(current, to);
  return kind !== 'none' && state.kind === 'covered' && buying ? 'subscribe' : kind;
}

function leagueState({ state }: BillingPageData): Extract<BillingPageData['state'], { kind: 'covered' | 'held_back' }> | null {
  return state.kind === 'covered' || state.kind === 'held_back' ? state : null;
}

function fallbackPlan({ state }: BillingPageData): CoveringPlan | null {
  return ((state.kind === 'managed' || state.kind === 'trial') && state.fallback) || null;
}

/**
 * Why a team in a league with a plan can't make this change, or null. It is
 * never sold a plan its league already matches or beats, whatever plan of its
 * own it has. Ending its own plan is fine, except one that holds it back: a paid
 * record like that is DiamondOS's to end (`applyLeaguePlan` ends only a Free one).
 */
function blockedByLeague({ current, state }: BillingPageData, to: PlanSelection): string | null {
  const leaguePlan = leaguePlanOf(state);
  if (!leaguePlan) return null;
  if (to.tier === SubscriptionTier.FREE && state.kind !== 'covered') {
    return state.kind === 'held_back'
      ? `Your team's ${PLAN_LABEL[current.tier]} plan is managed by DiamondOS. Contact us to switch to ${leaguePlan.by}'s plan.`
      : null;
  }
  // Dropping player profiles from a plan set by hand buys nothing.
  if (state.kind === 'managed' && onlyDropsPlayerProfiles(current, to)) return null;

  const difference = tierRank(to.tier) - tierRank(leaguePlan.tier);
  if (difference > 0) return null;
  const given = `${coveringPayer(leaguePlan)} already gives you ${PLAN_LABEL[leaguePlan.tier]}.`;
  return difference < 0 ? `${given} ${PLAN_LABEL[to.tier]} would give you less.` : given;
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
): Promise<
  Pick<PlanChangeReviewData, 'gains' | 'losses' | 'keeps' | 'affected' | 'playersLosing' | 'playerProfilesEnd'>
> {
  const { owner } = page;
  const [gained, lost] = await changedFeatures(db, owner, preview.changes);

  const [counts, kept] = await Promise.all([
    loadChangeFacts(db, actorUserId, owner.type, (feature) =>
      preview.changes.flatMap((row) => (row.entity_type === 'team' && row.lost.includes(feature) ? [row.entity_id] : [])),
    ),
    keptFeatures(db, page, { gained: gained.features, lost: lost.features, overridden: preview.kept }),
  ]);
  const lossFacts: ChangeFacts = { ...counts, leagueManagement: lost.leagueManagement };
  const gainFacts: ChangeFacts = { leagueManagement: gained.leagueManagement };
  const playersLosing = losingPlayers(page, preview.players_losing);

  return {
    gains: catalogEntries(owner.type, gained.features).map(({ key, label, description }) => ({
      feature: key,
      label,
      text: PLAN_CHANGE_COPY[key].gain?.(owner.type, gainFacts) ?? description,
      data: null,
    })),
    // Losing Player Pro is told by playersLosing: who loses it, and when.
    losses: catalogEntries(owner.type, lost.features)
      .filter(({ key }) => key !== Feature.PLAYER_PRO)
      .map(({ key, label }) => ({
        feature: key,
        label,
        text: PLAN_CHANGE_COPY[key].loss(owner.type, lossFacts),
        data: PLAN_CHANGE_COPY[key].data(lossFacts),
      })),
    keeps: [
      ...CORE_INCLUDED.map((item) => item.label),
      ...catalogEntries(owner.type, kept)
        .filter(({ key }) => !(key === Feature.PLAYER_PRO && playersLosing))
        .map(({ label }) => label),
    ],
    affected: owner.type === 'team' ? NOBODY : affectedByOrganization(page, preview.changes),
    playersLosing,
    playerProfilesEnd: lost.features.has(Feature.PLAYER_PRO),
  };
}

/** Throws when the grace period isn't known: players must not be told a guess. */
function losingPlayers({ playerProGraceDays }: BillingPageData, count: number): PlanChangeReviewData['playersLosing'] {
  if (count === 0) return null;
  if (playerProGraceDays === null) throw new Error('No plan record gives a Player Pro grace period.');
  return { count, graceDays: playerProGraceDays };
}

interface ChangedFeatures {
  features: ReadonlySet<string>;
  /** See `ChangeFacts`: where league management changes, when not everywhere. */
  leagueManagement?: ChangeFacts['leagueManagement'];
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
  const homePageMayChange = changes.some(
    (row) => row.entity_type === 'organization' && [...row.gained, ...row.lost].includes(Feature.LEAGUE_MANAGEMENT),
  );
  const hasHomePage = homePageMayChange && (await hasOrganizationHomePage(db, owner.id));
  return [organizationFeatures(changes, 'gained', hasHomePage), organizationFeatures(changes, 'lost', hasHomePage)];
}

/**
 * Each feature from the rows of what the app checks it on: team-level features
 * from the teams (a league's own row changes nothing anyone sees), league
 * management from the leagues, their teams and, when it has a home page, the
 * organization, and the registration form from the organization.
 */
function organizationFeatures(
  changes: readonly EntityChange[],
  direction: Direction,
  hasHomePage: boolean,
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
  if (inLeagues && onHomePage) return { features };
  return { features, leagueManagement: inLeagues ? 'leagues' : 'organization_home' };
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

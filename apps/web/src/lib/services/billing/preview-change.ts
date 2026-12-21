import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import {
  FEATURE_CATALOG,
  Feature,
  PLAN_CHANGE_COPY,
  PLAN_TIERS,
  SubscriptionTier,
  buildBill,
  planChangeKind,
  takesEffect,
  type BillLine,
  type BillingOwnerType,
  type ChangeKind,
  type FeatureCatalogEntry,
  type PlanSelection,
} from '@baseball/shared';
import { reportError } from '@/lib/errors/report-error';
import { CORE_INCLUDED } from '@/lib/pricing/pricing-plans';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '../result';
import type { BillingOwner } from './authorize';
import { REVIEW_ERROR_AREA, loadChangeFacts, loadGraceDays } from './change-facts';
import { loadBilling, type BillingPageData } from './load-billing';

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
  /** The bill after the change; null when a price it needs isn't set, or the change can't be made. */
  bill: { lines: BillLine[]; totalCents: number } | null;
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
const PLAN_LABEL: Record<SubscriptionTier, string> = {
  [SubscriptionTier.FREE]: 'Free',
  [SubscriptionTier.STARTER]: 'Starter',
  [SubscriptionTier.PRO]: 'Pro',
};

/** What the app checks on the organization itself, so its own row says whether it has them. */
const ORGANIZATION_RESOLVED: ReadonlySet<string> = new Set([Feature.CUSTOM_REGISTRATION_FORM, Feature.LEAGUE_MANAGEMENT]);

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

  // Player profiles are sold with Pro only.
  const to: PlanSelection = { tier: plan, period, playerProfiles: players && plan === SubscriptionTier.PRO };
  const kind = reviewKind(page, to);
  const timing: PlanChangeReviewData['takesEffect'] | null = kind === 'use_league_plan' ? 'now' : takesEffect(kind);
  if (kind === 'none' || timing === null) return serviceError('conflict', 'This is already the current plan.');

  const base = { owner: page.owner, readOnly: page.readOnly, from: page.current, to, kind, takesEffect: timing };
  const unavailable = (reason: string): ServiceResult<PlanChangeReviewData> =>
    serviceOk({ ...base, gains: [], losses: [], keeps: [], affected: NOBODY, playersLosing: null, bill: null, unavailable: reason });

  const alreadyCovered = kind === 'use_league_plan' ? null : leagueGivesAsMuch(page, to);
  if (alreadyCovered) return unavailable(alreadyCovered);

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
 * Which change this is for the customer. A held back team moving to Free gives
 * up its own record for its league's plan. A covered team and a trial have paid
 * for nothing yet, so buying any plan is a first purchase.
 */
function reviewKind(page: BillingPageData, to: PlanSelection): PlanChangeReviewData['kind'] | 'none' {
  const { state, current } = page;
  const buying = to.tier !== SubscriptionTier.FREE;
  if (state.kind === 'held_back' && !buying) return 'use_league_plan';
  if (state.kind === 'trial' && buying) return 'subscribe';

  const kind = planChangeKind(current, to);
  return kind !== 'none' && state.kind === 'covered' && buying ? 'subscribe' : kind;
}

/** Why a team shouldn't move to a plan its league already matches or beats, or null. */
function leagueGivesAsMuch({ state }: BillingPageData, to: PlanSelection): string | null {
  if (state.kind !== 'covered' && state.kind !== 'held_back') return null;
  const difference = PLAN_TIERS.indexOf(to.tier) - PLAN_TIERS.indexOf(state.tier);
  if (difference > 0) return null;
  const given = `${state.by} already gives you ${PLAN_LABEL[state.tier]}.`;
  return difference < 0 ? `${given} ${PLAN_LABEL[to.tier]} would give you less.` : given;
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
): Promise<Pick<PlanChangeReviewData, 'gains' | 'losses' | 'keeps' | 'affected' | 'playersLosing'>> {
  const { owner } = page;
  const gained = changedFeatures(owner.type, preview.changes, 'gained');
  const lost = changedFeatures(owner.type, preview.changes, 'lost');

  const [facts, playersLosing] = await Promise.all([
    loadChangeFacts(db, actorUserId, owner.type, (feature) =>
      preview.changes.flatMap((row) => (row.entity_type === 'team' && row.lost.includes(feature) ? [row.entity_id] : [])),
    ),
    preview.players_losing > 0
      ? loadGraceDays(db, owner).then((graceDays) => ({ count: preview.players_losing, graceDays }))
      : null,
  ]);

  return {
    gains: catalogEntries(owner.type, gained).map(({ key, label, description }) => ({
      feature: key,
      label,
      text: description,
      data: null,
    })),
    // Losing Player Pro is told by playersLosing: who loses it, and when.
    losses: catalogEntries(owner.type, lost)
      .filter(({ key }) => key !== Feature.PLAYER_PRO)
      .map(({ key, label }) => ({
        feature: key,
        label,
        text: PLAN_CHANGE_COPY[key].loss(owner.type, facts),
        data: PLAN_CHANGE_COPY[key].data(facts),
      })),
    keeps: [
      ...CORE_INCLUDED.map((item) => item.label),
      ...catalogEntries(owner.type, new Set(preview.kept))
        .filter(({ key }) => !lost.has(key) && !(key === Feature.PLAYER_PRO && playersLosing))
        .map(({ label }) => label),
    ],
    affected: owner.type === 'team' ? NOBODY : affectedByOrganization(page, preview.changes),
    playersLosing,
  };
}

/**
 * The features gained or lost. An organization's are its leagues' and teams':
 * its own row can't see their overrides, so it adds only what the app checks on
 * the organization itself.
 */
function changedFeatures(
  ownerType: BillingOwnerType,
  changes: readonly EntityChange[],
  direction: Direction,
): ReadonlySet<string> {
  return new Set(
    changes.flatMap((row) =>
      ownerType === 'organization' && row.entity_type === 'organization'
        ? row[direction].filter((feature) => ORGANIZATION_RESOLVED.has(feature))
        : row[direction],
    ),
  );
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

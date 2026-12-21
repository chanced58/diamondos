import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { Feature, PLAN_TIERS, SubscriptionTier, type BillPrices, type PlanSelection } from '@baseball/shared';
import { BILLING_PRICES } from '@/lib/billing/prices';
import {
  effectiveTier,
  entityKey,
  readAll,
  readByIds,
  readEntityPlans,
  readPlanRecords,
  type PlanRecordRow,
} from '../plan-features/entity-features';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '../result';
import { authorizeBilling, type BillingOwner } from './authorize';

export type BillingState =
  | { kind: 'free' }
  | { kind: 'managed' }
  | { kind: 'trial'; endsAt: string | null }
  | { kind: 'covered'; by: string; tier: SubscriptionTier }
  | { kind: 'held_back'; by: string; tier: SubscriptionTier; canUseLeaguePlan: boolean };

export interface BillingTeamLine {
  id: string;
  name: string;
  leagueName: string;
  counted: boolean;
  reason: 'own_plan' | 'league_plan' | null;
}

export interface BillingPageData {
  owner: BillingOwner;
  readOnly: boolean;
  state: BillingState;
  current: PlanSelection;
  teams: { counted: number; list: BillingTeamLine[] };
  players: number;
  /** Days players keep Player Pro once the owner's own plan stops covering them; null without a counting record. */
  playerProGraceDays: number | null;
  prices: BillPrices;
}

interface OpenRecord extends PlanRecordRow {
  trial_ends_at: string | null;
  includes_player_pro: boolean | null;
}

const RECORD_COLUMNS =
  'entity_type, team_id, league_id, organization_id, tier, status, trial_ends_at, includes_player_pro, player_pro_grace_days';
/** Statuses of a record that grants its plan. */
export const COUNTING_STATUSES = ['active', 'trial'];
const TIER_RANK = (tier: SubscriptionTier): number => PLAN_TIERS.indexOf(tier);

function failed<T>(action: string, subject: string, actorUserId: string, error: unknown): ServiceResult<T> {
  console.error(`[billing] ${action} failed ${subject} actor=${actorUserId}:`, error);
  return serviceError('failed', 'Something went wrong. Please try again.');
}

const billingRefSchema = z.object({ type: z.enum(['team', 'organization']), id: z.string().uuid() });

const tierOf = (value: string): SubscriptionTier => effectiveTier(value) as SubscriptionTier;

/** The higher tier first; an active record before a trial one of the same tier. */
function strongestRecord(records: readonly OpenRecord[]): OpenRecord | null {
  const ranked = [...records].sort(
    (a, b) =>
      TIER_RANK(tierOf(b.tier)) - TIER_RANK(tierOf(a.tier)) ||
      Number(b.status === 'active') - Number(a.status === 'active'),
  );
  return ranked[0] ?? null;
}

function selectionOf(record: OpenRecord | null): PlanSelection {
  return {
    tier: record ? tierOf(record.tier) : SubscriptionTier.FREE,
    period: 'monthly',
    playerProfiles: record?.includes_player_pro === true,
  };
}

/** The longest grace of the records with the add-on, as grace is stamped; of any record when a tier covers players. */
function longestGraceDays(records: readonly OpenRecord[]): number | null {
  const withAddon = records.filter((record) => record.includes_player_pro);
  const days = (withAddon.length > 0 ? withAddon : records).flatMap((record) => record.player_pro_grace_days ?? []);
  return days.length > 0 ? Math.max(...days) : null;
}

/** Free, managed (paid, set by hand) or trial, from the record that applies. */
function ownState(record: OpenRecord | null): BillingState {
  if (!record || tierOf(record.tier) === SubscriptionTier.FREE) return { kind: 'free' };
  return record.status === 'trial' ? { kind: 'trial', endsAt: record.trial_ends_at } : { kind: 'managed' };
}

/** The data behind a team's or organization's Billing page. */
export async function loadBilling(
  db: SupabaseClient,
  actorUserId: string,
  input: unknown,
): Promise<ServiceResult<BillingPageData>> {
  const parsed = billingRefSchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const ref = parsed.data;

  const access = await authorizeBilling(db, actorUserId, ref);
  if (!access.ok) return access;

  try {
    const loaded =
      ref.type === 'team' ? await loadTeamBilling(db, ref.id) : await loadOrganizationBilling(db, ref.id);
    return serviceOk({ ...access.data, ...loaded, prices: BILLING_PRICES });
  } catch (error) {
    return failed('loadBilling', `${ref.type}=${ref.id}`, actorUserId, error);
  }
}

type Loaded = Pick<BillingPageData, 'state' | 'current' | 'teams' | 'players' | 'playerProGraceDays'>;

async function loadTeamBilling(db: SupabaseClient, teamId: string): Promise<Loaded> {
  const [records, leagues] = await Promise.all([
    readPlanRecords(db, { team: [teamId] }, COUNTING_STATUSES, RECORD_COLUMNS),
    readTeamLeagues(db, teamId),
  ]);
  const ownRecords = (records.get(entityKey('team', teamId)) ?? []) as OpenRecord[];
  const own = strongestRecord(ownRecords);
  const covering = await strongestLeaguePlan(db, leagues);

  const { state, current } = teamState(own, covering);
  if (state.kind === 'covered') current.playerProfiles = await coveredIncludesPlayerPro(db, teamId);
  const players = await countPlayerLogins(db, [teamId]);
  return { state, current, teams: { counted: 1, list: [] }, players, playerProGraceDays: longestGraceDays(ownRecords) };
}

/** True when any plan covering the team includes Player Pro, by tier or add-on. */
async function coveredIncludesPlayerPro(db: SupabaseClient, teamId: string): Promise<boolean> {
  const { data, error } = await db.rpc('entity_feature_covering_plans', {
    p_entity_type: 'team',
    p_entity_ids: [teamId],
    p_feature: Feature.PLAYER_PRO,
  });
  if (error) throw error;
  return ((data ?? []) as Array<{ by_tier: boolean; by_addon: boolean }>).some((row) => row.by_tier || row.by_addon);
}

function teamState(
  own: OpenRecord | null,
  covering: { by: string; tier: SubscriptionTier } | null,
): Pick<Loaded, 'state' | 'current'> {
  const ownTier = own ? tierOf(own.tier) : SubscriptionTier.FREE;
  const leagueOutranks = covering !== null && TIER_RANK(covering.tier) > TIER_RANK(ownTier);

  if (!own && covering) {
    return {
      state: { kind: 'covered', by: covering.by, tier: covering.tier },
      current: { tier: covering.tier, period: 'monthly', playerProfiles: false },
    };
  }
  if (own && leagueOutranks) {
    return {
      state: { kind: 'held_back', by: covering.by, tier: covering.tier, canUseLeaguePlan: ownTier === SubscriptionTier.FREE },
      current: selectionOf(own),
    };
  }
  return { state: ownState(own), current: selectionOf(own) };
}

/** The active leagues a team is in. */
async function readTeamLeagues(db: SupabaseClient, teamId: string): Promise<Array<{ id: string; name: string }>> {
  const rows = await readAll<{ league_id: string; leagues: { name: string } | Array<{ name: string }> | null }>(
    (from, to) =>
      db
        .from('league_members')
        .select('league_id, leagues(name)')
        .eq('team_id', teamId)
        .eq('is_active', true)
        .order('league_id')
        .range(from, to),
  );
  return rows.map((row) => ({
    id: row.league_id,
    name: (Array.isArray(row.leagues) ? row.leagues[0]?.name : row.leagues?.name) ?? '',
  }));
}

/** The highest plan among the leagues' (a league's is the higher of its own and its organization's); ties go to the league name. */
async function strongestLeaguePlan(
  db: SupabaseClient,
  leagues: ReadonlyArray<{ id: string; name: string }>,
): Promise<{ by: string; tier: SubscriptionTier } | null> {
  if (leagues.length === 0) return null;
  const plans = await readEntityPlans(db, 'league', leagues.map((league) => league.id));
  const candidates = leagues
    .map((league) => ({ by: league.name, tier: tierOf(plans.get(league.id)?.tier ?? 'free') }))
    .filter((candidate) => candidate.tier !== SubscriptionTier.FREE)
    .sort((a, b) => TIER_RANK(b.tier) - TIER_RANK(a.tier) || a.by.localeCompare(b.by));
  return candidates[0] ?? null;
}

async function loadOrganizationBilling(db: SupabaseClient, organizationId: string): Promise<Loaded> {
  const leagues = await readAll<{ id: string }>((from, to) =>
    db.from('leagues').select('id').eq('organization_id', organizationId).order('id').range(from, to),
  );
  const rows = await readAll<{
    team_id: string;
    team_name: string;
    league_name: string;
    counted: boolean;
    reason: string | null;
  }>((from, to) => db.rpc('billable_teams', { p_organization_id: organizationId }).range(from, to));

  // With one league the plan is stored on it; a record of the organization's own counts too.
  const records = await readPlanRecords(
    db,
    { organization: [organizationId], league: leagues.length === 1 ? [leagues[0].id] : [] },
    COUNTING_STATUSES,
    RECORD_COLUMNS,
  );
  const candidates = [
    ...(records.get(entityKey('organization', organizationId)) ?? []),
    ...(leagues.length === 1 ? records.get(entityKey('league', leagues[0].id)) ?? [] : []),
  ] as OpenRecord[];
  const record = strongestRecord(candidates);

  const list: BillingTeamLine[] = rows.map((row) => ({
    id: row.team_id,
    name: row.team_name,
    leagueName: row.league_name,
    counted: row.counted,
    reason: row.reason === 'own_plan' || row.reason === 'league_plan' ? row.reason : null,
  }));
  const counted = list.filter((team) => team.counted);
  return {
    state: ownState(record),
    current: selectionOf(record),
    teams: { counted: counted.length, list },
    players: await countPlayerLogins(db, counted.map((team) => team.id)),
    playerProGraceDays: longestGraceDays(candidates),
  };
}

/** Distinct logins on active, non-guest players with an active membership on the teams. Works before the add-on is on. */
async function countPlayerLogins(db: SupabaseClient, teamIds: readonly string[]): Promise<number> {
  type Row = { players: PlayerRow | PlayerRow[] | null };
  type PlayerRow = { user_id: string | null; is_active: boolean; is_guest_only: boolean };
  const rows = await readByIds<Row>(teamIds, (chunk, from, to) =>
    db
      .from('player_team_memberships')
      .select('players!inner(user_id, is_active, is_guest_only)')
      .in('team_id', chunk)
      .eq('is_active', true)
      .order('id')
      .range(from, to),
  );
  const logins = new Set<string>();
  for (const row of rows) {
    const player = Array.isArray(row.players) ? row.players[0] : row.players;
    if (player?.user_id && player.is_active && !player.is_guest_only) logins.add(player.user_id);
  }
  return logins.size;
}

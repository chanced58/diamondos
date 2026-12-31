import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { Feature, SubscriptionTier, tierRank, type BillPrices, type PlanSelection } from '@baseball/shared';
import { BILLING_PRICES } from '@/lib/billing/prices';
import { createStripeClient, stripeBillingConfig } from '@/lib/billing/stripe/config';
import { hasOpenStripeSubscription, readStripeTeamBilling } from '@/lib/billing/stripe/store';
import {
  effectiveTier,
  entityKey,
  readAll,
  readByIds,
  readEntityPlans,
  readPlanRecords,
  type EntityPlanRow,
  type PlanRecordRow,
} from '../plan-features/entity-features';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '../result';
import { authorizeBilling, type BillingOwner } from './authorize';

/** The plan a team gets, or would get, from its league or from the tournament it was made for. */
export interface CoveringPlan {
  /** Who pays for it, the league or its organization, or the tournament that gives it. */
  by: string;
  /** The team's league, when its organization pays, so the team knows whose plan it is. */
  via?: string;
  tier: SubscriptionTier;
  /** Set on a fallback that a tournament gives, which has no plan to speak of. */
  fromTournament?: true;
}

/** `fallback` is the plan a team goes to when its own ends; without one that is Free. */
export type BillingState =
  | { kind: 'free' }
  | { kind: 'managed'; fallback?: CoveringPlan }
  | { kind: 'stripe'; fallback?: CoveringPlan }
  | { kind: 'trial'; endsAt: string | null; fallback?: CoveringPlan }
  | ({ kind: 'covered' } & CoveringPlan)
  | ({ kind: 'held_back'; canUseLeaguePlan: boolean } & CoveringPlan);

export interface BillingTeamLine {
  id: string;
  name: string;
  leagueId: string;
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
  /** Whose plan, other than the team's own, already gives its players Player Pro. */
  playerProfilesFrom?: string;
  /** Days players keep Player Pro once the owner's own plan stops covering them; null without a counting record. */
  playerProGraceDays: number | null;
  prices: BillPrices;
  stripe?: {
    status: string | null;
    hasSubscription: boolean;
    pendingCheckout: boolean;
    periodEnd: string | null;
    cancelAtPeriodEnd: boolean;
    invoices: { date: string; totalCents: number; status: string; href: string | null }[];
    invoicesUnavailable: boolean;
  };
}

interface OpenRecord extends PlanRecordRow {
  trial_ends_at: string | null;
  includes_player_pro: boolean | null;
}

const RECORD_COLUMNS =
  'entity_type, team_id, league_id, organization_id, tier, status, trial_ends_at, includes_player_pro, player_pro_grace_days';
/** Statuses of a record that grants its plan. */
export const COUNTING_STATUSES = ['active', 'trial'];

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
      tierRank(tierOf(b.tier)) - tierRank(tierOf(a.tier)) ||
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

/** Free, managed (paid, set by hand) or trial, from the record that applies, and what a team falls back to without it. */
function ownState(record: OpenRecord | null, covering: CoveringPlan | null = null): BillingState {
  if (!record || tierOf(record.tier) === SubscriptionTier.FREE) return { kind: 'free' };
  const fallback = covering ? { fallback: covering } : {};
  return record.status === 'trial'
    ? { kind: 'trial', endsAt: record.trial_ends_at ?? null, ...fallback }
    : { kind: 'managed', ...fallback };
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
    const stripeConfig = ref.type === 'team' ? stripeBillingConfig() : null;
    if (stripeConfig) {
      const row = await readStripeTeamBilling(db, ref.id);
      const hasSubscription = row !== null && hasOpenStripeSubscription(row);
      if (hasSubscription && loaded.state.kind === 'managed') {
        loaded.state = { ...loaded.state, kind: 'stripe' };
      } else if (hasSubscription && loaded.state.kind === 'held_back' && !loaded.state.canUseLeaguePlan) {
        loaded.state = { kind: 'stripe', fallback: { by: loaded.state.by, via: loaded.state.via, tier: loaded.state.tier, fromTournament: loaded.state.fromTournament } };
      }
      let invoices: NonNullable<BillingPageData['stripe']>['invoices'] = [];
      let invoicesUnavailable = false;
      if (row?.stripe_customer_id) {
        try {
          const stripe = createStripeClient(stripeConfig);
          const list = await stripe.invoices.list({ customer: row.stripe_customer_id, limit: 10 });
          invoices = list.data.filter((invoice) => invoice.livemode === stripeConfig.live).map((invoice) => ({
            date: new Date(invoice.created * 1000).toISOString(),
            totalCents: invoice.total,
            status: invoice.status ?? 'unknown',
            href: invoice.hosted_invoice_url ?? null,
          }));
        } catch (error) {
          console.error(`[billing.stripe] Invoice history unavailable team=${ref.id}`, error);
          invoicesUnavailable = true;
        }
      }
      return serviceOk({
        ...access.data, ...loaded, prices: BILLING_PRICES,
        stripe: {
          status: row?.stripe_status ?? null,
          hasSubscription,
          pendingCheckout: row?.stripe_status === 'checkout_pending',
          periodEnd: row?.current_period_end ?? null,
          cancelAtPeriodEnd: row?.cancel_at_period_end ?? false,
          invoices, invoicesUnavailable,
        },
      });
    }
    return serviceOk({ ...access.data, ...loaded, prices: BILLING_PRICES });
  } catch (error) {
    return failed('loadBilling', `${ref.type}=${ref.id}`, actorUserId, error);
  }
}

type Loaded = Pick<
  BillingPageData,
  'state' | 'current' | 'teams' | 'players' | 'playerProfilesFrom' | 'playerProGraceDays'
>;

async function loadTeamBilling(db: SupabaseClient, teamId: string): Promise<Loaded> {
  const [records, leagues, plans] = await Promise.all([
    readPlanRecords(db, { team: [teamId] }, COUNTING_STATUSES, RECORD_COLUMNS),
    readTeamLeagues(db, teamId),
    readEntityPlans(db, 'team', [teamId]),
  ]);
  const ownRecords = (records.get(entityKey('team', teamId)) ?? []) as OpenRecord[];
  const own = strongestRecord(ownRecords);
  const league = await strongestLeaguePlan(db, leagues);
  const tournament = await tournamentPlan(db, teamId, plans.get(teamId), league);

  const { state, current } = teamState(own, league, tournament);
  const playerProfilesFrom = await otherPlayerProPayer(db, teamId);
  // A covered team's current plan is the one it is given; every other state's is its own.
  if (state.kind === 'covered' && playerProfilesFrom !== null) current.playerProfiles = true;
  return {
    state,
    current,
    teams: { counted: 1, list: [] },
    players: await countPlayerLogins(db, [teamId]),
    ...(playerProfilesFrom !== null && { playerProfilesFrom }),
    playerProGraceDays: longestGraceDays(ownRecords),
  };
}

/** Whose plan covers the team's players with Player Pro, by tier or add-on, the team's own aside; null when none does. */
async function otherPlayerProPayer(db: SupabaseClient, teamId: string): Promise<string | null> {
  const { data, error } = await db.rpc('entity_feature_covering_plans', {
    p_entity_type: 'team',
    p_entity_ids: [teamId],
    p_feature: Feature.PLAYER_PRO,
  });
  if (error) throw error;
  const plans = (data ?? []) as Array<{
    owner_type: string;
    owner_name: string;
    by_tier: boolean;
    by_addon: boolean;
  }>;
  return plans.find((plan) => plan.owner_type !== 'team' && (plan.by_tier || plan.by_addon))?.owner_name ?? null;
}

/**
 * What the tournament a team was made for gives it, or null. The resolver names
 * the tournament only while it decides the team's tier. A team on a plan of its
 * own goes back to it when that plan ends, unless a league's plan, which is
 * never lower, covers the team then.
 *
 * That plan is the Starter `private.entity_plan_tier` gives a tournament-only
 * team, repeated here because the resolver doesn't report it while another plan
 * decides. The Tournament Pro pack must change both.
 */
async function tournamentPlan(
  db: SupabaseClient,
  teamId: string,
  plan: EntityPlanRow | undefined,
  league: CoveringPlan | null,
): Promise<CoveringPlan | null> {
  if (plan?.source_entity_type === 'tournament') return { by: plan.source_name ?? '', tier: tierOf(plan.tier) };
  if (plan?.source_entity_type !== 'team' || league) return null;

  // The resolver's order: the latest tournament first.
  const { data, error } = await db
    .from('tournaments')
    .select('name, tournament_teams!inner(team_id)')
    .eq('tournament_teams.team_id', teamId)
    .eq('tournament_teams.is_tournament_only', true)
    .order('start_date', { ascending: false })
    .order('id')
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data ? { by: (data as { name: string }).name, tier: SubscriptionTier.STARTER, fromTournament: true } : null;
}

function teamState(
  own: OpenRecord | null,
  league: CoveringPlan | null,
  tournament: CoveringPlan | null,
): Pick<Loaded, 'state' | 'current'> {
  const ownTier = own ? tierOf(own.tier) : SubscriptionTier.FREE;
  const leagueIsHigher = league !== null && tournament !== null && tierRank(league.tier) > tierRank(tournament.tier);
  const covering = tournament === null || leagueIsHigher ? league : tournament;
  // A Free record holds a team back from its league's plan, never from what its tournament gives it.
  const isCovered = !own || (ownTier === SubscriptionTier.FREE && covering === tournament);
  const leagueOutranks = covering !== null && tierRank(covering.tier) > tierRank(ownTier);

  if (covering && isCovered) {
    return {
      state: { kind: 'covered', ...covering },
      current: { ...selectionOf(own), tier: covering.tier },
    };
  }
  if (own && leagueOutranks) {
    // Its own record keeps the league's plan away, but not what its tournament gives it.
    const tournamentOutranks = tournament !== null && tierRank(tournament.tier) > tierRank(ownTier);
    return {
      state: { kind: 'held_back', ...covering, canUseLeaguePlan: ownTier === SubscriptionTier.FREE },
      current: tournamentOutranks ? { ...selectionOf(own), tier: tournament.tier } : selectionOf(own),
    };
  }
  return { state: ownState(own, covering), current: selectionOf(own) };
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

/**
 * The highest plan among the leagues' (a league's is the higher of its own and
 * its organization's), with who pays for it. Ties go as the resolver breaks
 * them: a league's own plan before an organization's, then the payer's name.
 */
async function strongestLeaguePlan(
  db: SupabaseClient,
  leagues: ReadonlyArray<{ id: string; name: string }>,
): Promise<CoveringPlan | null> {
  if (leagues.length === 0) return null;
  const plans = await readEntityPlans(db, 'league', leagues.map((league) => league.id));
  const candidates = leagues
    .map((league) => {
      const plan = plans.get(league.id);
      const byOrganization = plan?.source_entity_type === 'organization';
      const by = (byOrganization && plan?.source_name) || league.name;
      return { by, league: league.name, byOrganization, tier: tierOf(plan?.tier ?? 'free') };
    })
    .filter((candidate) => candidate.tier !== SubscriptionTier.FREE)
    .sort(
      (a, b) =>
        tierRank(b.tier) - tierRank(a.tier) ||
        Number(a.byOrganization) - Number(b.byOrganization) ||
        a.by.localeCompare(b.by),
    );
  const strongest = candidates[0];
  if (!strongest) return null;
  const { by, league, tier } = strongest;
  // A one-league organization carries its league's name, so naming both says nothing more.
  return by === league ? { by, tier } : { by, via: league, tier };
}

export async function readOrganizationLeagueIds(db: SupabaseClient, organizationId: string): Promise<string[]> {
  const leagues = await readAll<{ id: string }>((from, to) =>
    db.from('leagues').select('id').eq('organization_id', organizationId).order('id').range(from, to),
  );
  return leagues.map((league) => league.id);
}

async function loadOrganizationBilling(db: SupabaseClient, organizationId: string): Promise<Loaded> {
  const leagueIds = await readOrganizationLeagueIds(db, organizationId);
  const rows = await readAll<{
    team_id: string;
    team_name: string;
    league_id: string;
    league_name: string;
    counted: boolean;
    reason: string | null;
  }>((from, to) => db.rpc('billable_teams', { p_organization_id: organizationId }).range(from, to));

  // With one league the plan is stored on it; a record of the organization's own counts too.
  const records = await readPlanRecords(
    db,
    { organization: [organizationId], league: leagueIds.length === 1 ? leagueIds : [] },
    COUNTING_STATUSES,
    RECORD_COLUMNS,
  );
  const candidates = [
    ...(records.get(entityKey('organization', organizationId)) ?? []),
    ...(leagueIds.length === 1 ? records.get(entityKey('league', leagueIds[0])) ?? [] : []),
  ] as OpenRecord[];
  const record = strongestRecord(candidates);

  const list: BillingTeamLine[] = rows.map((row) => ({
    id: row.team_id,
    name: row.team_name,
    leagueId: row.league_id,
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

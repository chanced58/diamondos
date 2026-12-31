/**
 * The client calls this module makes. Structural rather than esm.sh's
 * SupabaseClient, whose types pull in npm:@types/node and break `deno test`.
 */
interface TierQuery {
  select(columns: string): TierQuery;
  eq(column: string, value: unknown): TierQuery;
  in(column: string, values: unknown[]): TierQuery;
  limit(count: number): TierQuery;
  maybeSingle<Row>(): PromiseLike<{ data: Row | null; error: unknown }>;
}
export interface TierClient {
  from(table: string): TierQuery;
}

/** Canonical tier values used by the application. */
type AppTier = 'free' | 'starter' | 'pro' | 'all_star';

/** Normalize a DB tier string to one of the four app tiers. */
function normalizeTier(dbTier: string): AppTier {
  if (dbTier === 'starter') return 'starter';
  if (dbTier === 'pro') return 'pro';
  if (dbTier === 'all_star' || dbTier === 'enterprise') return 'all_star';
  return 'free';
}

const APP_TIER_ORDER: AppTier[] = ['free', 'starter', 'pro', 'all_star'];

function higherAppTier(a: AppTier, b: AppTier): AppTier {
  return APP_TIER_ORDER.indexOf(a) >= APP_TIER_ORDER.indexOf(b) ? a : b;
}

/**
 * Resolves the effective subscription tier for a team.
 *
 * Resolution order:
 * 1. Direct team subscription (active/trial)
 * 2. The team's league's plan: the higher of the league's and its organization's
 * 3. Default → 'free'
 *
 * A tournament-only team is then raised to at least 'starter', as
 * `private.entity_plan_tier` does.
 */
export async function resolveEffectiveTier(
  supabase: TierClient,
  teamId: string,
): Promise<AppTier> {
  const tier = await resolvePlanTier(supabase, teamId);
  // Only 'free' is below the 'starter' a tournament-only team is raised to.
  if (tier !== 'free') return tier;

  const { data: tournamentTeam, error } = await supabase
    .from('tournament_teams')
    .select('tournament_id')
    .eq('team_id', teamId)
    .eq('is_tournament_only', true)
    .limit(1)
    .maybeSingle<{ tournament_id: string }>();
  if (error) console.error(`[resolve-tier] Failed to read tournaments for team ${teamId}:`, error);
  return tournamentTeam ? 'starter' : tier;
}

async function resolvePlanTier(supabase: TierClient, teamId: string): Promise<AppTier> {
  // 1. Check direct team subscription
  const { data: teamSub } = await supabase
    .from('subscriptions')
    .select('tier')
    .eq('entity_type', 'team')
    .eq('team_id', teamId)
    .in('status', ['active', 'trial'])
    .limit(1)
    .maybeSingle<{ tier: string }>();

  if (teamSub?.tier) return normalizeTier(teamSub.tier);

  // 2. The team's league: the higher of the league's plan and its organization's
  const { data: leagueMember } = await supabase
    .from('league_members')
    .select('league_id')
    .eq('team_id', teamId)
    .eq('is_active', true)
    .limit(1)
    .maybeSingle<{ league_id: string }>();

  if (leagueMember) {
    const { data: leagueSub } = await supabase
      .from('subscriptions')
      .select('tier')
      .eq('entity_type', 'league')
      .eq('league_id', leagueMember.league_id)
      .in('status', ['active', 'trial'])
      .limit(1)
      .maybeSingle<{ tier: string }>();

    const { data: league } = await supabase
      .from('leagues')
      .select('organization_id')
      .eq('id', leagueMember.league_id)
      .maybeSingle<{ organization_id: string | null }>();

    let organizationSub: { tier: string } | null = null;
    if (league?.organization_id) {
      const { data } = await supabase
        .from('subscriptions')
        .select('tier')
        .eq('entity_type', 'organization')
        .eq('organization_id', league.organization_id)
        .in('status', ['active', 'trial'])
        .limit(1)
        .maybeSingle<{ tier: string }>();
      organizationSub = data;
    }

    return higherAppTier(
      leagueSub?.tier ? normalizeTier(leagueSub.tier) : 'free',
      organizationSub?.tier ? normalizeTier(organizationSub.tier) : 'free',
    );
  }

  // 3. Default
  return 'free';
}

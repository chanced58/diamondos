import type { SupabaseClient } from '@supabase/supabase-js';
import { FEATURE_CATALOG, Feature, SubscriptionTier } from '@baseball/shared';

jest.mock('@/lib/errors/report-error', () => ({ reportError: jest.fn() }));
jest.mock('@/lib/team-tier', () => ({ resolveTeamPlan: jest.fn() }));
jest.mock('@/lib/league-tier', () => ({
  resolveLeagueTier: jest.fn(),
  resolveOrganizationTier: jest.fn(),
}));

import { reportError } from '@/lib/errors/report-error';
import { resolveTeamPlan } from '@/lib/team-tier';
import { resolveLeagueTier, resolveOrganizationTier } from '@/lib/league-tier';
import {
  loadFeatures,
  loadFeaturesWithTier,
  loadLeagueFeatures,
  loadOrganizationFeatures,
  loadTeamFeatures,
} from '../effective-features';

const row = (entity_id: string, feature: string, enabled: boolean) => ({
  entity_id,
  feature,
  enabled,
  tier: 'pro',
  source: 'tier',
  source_entity_type: null,
  source_entity_id: null,
  source_name: null,
});

function dbWith(rpc: jest.Mock): SupabaseClient {
  return { rpc } as unknown as SupabaseClient;
}

describe('effective features', () => {
  beforeEach(() => jest.clearAllMocks());

  it('should return the features the resolver marks enabled', async () => {
    const rpc = jest.fn().mockResolvedValue({
      data: [
        row('t1', Feature.LEAGUE_MANAGEMENT, true),
        row('t1', Feature.PLAYER_PRO, false),
      ],
      error: null,
    });
    const features = await loadTeamFeatures(dbWith(rpc), 't1');
    expect(features.has(Feature.LEAGUE_MANAGEMENT)).toBe(true);
    expect(features.has(Feature.PLAYER_PRO)).toBe(false);
    expect(rpc).toHaveBeenCalledWith('resolve_entity_features', {
      p_entity_type: 'team',
      p_entity_ids: ['t1'],
    });
  });

  it("should drop feature keys the app doesn't know", async () => {
    const rpc = jest.fn().mockResolvedValue({
      data: [row('t1', 'not_a_feature', true), row('t1', Feature.LEAGUE_MANAGEMENT, true)],
      error: null,
    });
    const features = await loadTeamFeatures(dbWith(rpc), 't1');
    expect([...features]).toEqual([Feature.LEAGUE_MANAGEMENT]);
  });

  it('should fall back to the default map for an All-Star team when the RPC fails', async () => {
    const rpc = jest.fn().mockResolvedValue({ data: null, error: { message: 'boom' } });
    (resolveTeamPlan as jest.Mock).mockResolvedValue({ tier: SubscriptionTier.ALL_STAR, fromLeague: false });
    const features = await loadTeamFeatures(dbWith(rpc), 't1');
    expect(features.has(Feature.LEAGUE_MANAGEMENT)).toBe(true);
    expect(reportError).toHaveBeenCalledWith(
      'features.resolve',
      expect.anything(),
      expect.objectContaining({ teamId: 't1' }),
    );
  });

  it('should batch many teams into one call', async () => {
    const ids = ['a', 'b', 'c'];
    const rpc = jest.fn().mockResolvedValue({
      data: [
        row('a', Feature.LEAGUE_MANAGEMENT, true),
        row('b', Feature.LEAGUE_MANAGEMENT, true),
        row('c', Feature.LEAGUE_MANAGEMENT, false),
      ],
      error: null,
    });
    const features = await loadFeatures(dbWith(rpc), 'team', ids);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(features.get('a')?.has(Feature.LEAGUE_MANAGEMENT)).toBe(true);
    expect(features.get('c')?.size).toBe(0);
  });

  it('should fall back and report when an entity is missing from a successful response', async () => {
    const rpc = jest.fn().mockResolvedValue({
      data: [row('a', Feature.LEAGUE_MANAGEMENT, true)],
      error: null,
    });
    (resolveTeamPlan as jest.Mock).mockResolvedValue({ tier: SubscriptionTier.ALL_STAR, fromLeague: false });
    const features = await loadFeatures(dbWith(rpc), 'team', ['a', 'b']);
    expect(features.get('b')?.has(Feature.LEAGUE_MANAGEMENT)).toBe(true);
    expect(reportError).toHaveBeenCalledWith('features.resolve', expect.any(Error), expect.anything());
  });

  it('should keep resolved entities exact and fall back only the missing one', async () => {
    const rpc = jest.fn().mockResolvedValue({
      data: [row('a', Feature.DIRECT_MESSAGES, false), row('a', Feature.LEAGUE_MANAGEMENT, false)],
      error: null,
    });
    (resolveTeamPlan as jest.Mock).mockResolvedValue({ tier: SubscriptionTier.ALL_STAR, fromLeague: false });
    const resolved = await loadFeaturesWithTier(dbWith(rpc), 'team', ['a', 'b']);
    // 'a' is overridden off and stays off; only 'b' takes the tier default.
    expect(resolved.get('a')).toEqual({ features: new Set(), tier: SubscriptionTier.PRO });
    expect(resolved.get('b')?.tier).toBeNull();
    expect(resolved.get('b')?.features.has(Feature.LEAGUE_MANAGEMENT)).toBe(true);
    expect(resolveTeamPlan).toHaveBeenCalledTimes(1);
  });

  it("should report each entity's resolver tier", async () => {
    const rpc = jest.fn().mockResolvedValue({
      data: [{ ...row('a', Feature.DIRECT_MESSAGES, true), tier: 'starter' }],
      error: null,
    });
    const resolved = await loadFeaturesWithTier(dbWith(rpc), 'team', ['a']);
    expect(resolved.get('a')?.tier).toBe(SubscriptionTier.STARTER);
  });

  it('should split 60 teams into several calls that each stay under the row cap', async () => {
    const ids = Array.from({ length: 60 }, (_, i) => `t${i}`);
    const rpc = jest.fn().mockImplementation(async (_fn: string, args: { p_entity_ids: string[] }) => ({
      data: args.p_entity_ids.flatMap((id) =>
        FEATURE_CATALOG.map((entry) => row(id, entry.key, true)),
      ),
      error: null,
    }));
    const features = await loadFeatures(dbWith(rpc), 'team', ids);
    expect(rpc.mock.calls.length).toBeGreaterThan(1);
    for (const [, args] of rpc.mock.calls) {
      expect(args.p_entity_ids.length * FEATURE_CATALOG.length).toBeLessThanOrEqual(1000);
    }
    expect(ids.every((id) => (features.get(id)?.size ?? 0) > 0)).toBe(true);
    expect(reportError).not.toHaveBeenCalled();
  });

  it('should keep league tools for a paid league plan when the resolver fails', async () => {
    const db = dbWith(jest.fn().mockResolvedValue({ data: null, error: { message: 'boom' } }));

    (resolveLeagueTier as jest.Mock).mockResolvedValue(SubscriptionTier.STARTER);
    const league = await loadLeagueFeatures(db, 'l1');
    expect(league.has(Feature.LEAGUE_MANAGEMENT)).toBe(true);
    expect(league.has(Feature.LEAGUE_WIDE_STATS)).toBe(false);

    (resolveOrganizationTier as jest.Mock).mockResolvedValue(SubscriptionTier.STARTER);
    expect((await loadOrganizationFeatures(db, 'o1')).has(Feature.LEAGUE_MANAGEMENT)).toBe(true);

    (resolveTeamPlan as jest.Mock).mockResolvedValue({ tier: SubscriptionTier.STARTER, fromLeague: true });
    expect((await loadTeamFeatures(db, 't1')).has(Feature.LEAGUE_MANAGEMENT)).toBe(true);
    (resolveTeamPlan as jest.Mock).mockResolvedValue({ tier: SubscriptionTier.STARTER, fromLeague: false });
    expect((await loadTeamFeatures(db, 't2')).has(Feature.LEAGUE_MANAGEMENT)).toBe(false);

    (resolveLeagueTier as jest.Mock).mockResolvedValue(SubscriptionTier.FREE);
    expect((await loadLeagueFeatures(db, 'l2')).has(Feature.LEAGUE_MANAGEMENT)).toBe(false);
  });
});

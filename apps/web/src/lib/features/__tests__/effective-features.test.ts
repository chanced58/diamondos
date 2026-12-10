import type { SupabaseClient } from '@supabase/supabase-js';
import { Feature, SubscriptionTier } from '@baseball/shared';

jest.mock('@/lib/errors/report-error', () => ({ reportError: jest.fn() }));
jest.mock('@/lib/team-tier', () => ({ resolveTeamTier: jest.fn() }));
jest.mock('@/lib/league-tier', () => ({
  resolveLeagueTier: jest.fn(),
  resolveOrganizationTier: jest.fn(),
}));

import { reportError } from '@/lib/errors/report-error';
import { resolveTeamTier } from '@/lib/team-tier';
import { loadFeatures, loadTeamFeatures } from '../effective-features';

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

  it('should fall back to the default map for a Pro team when the RPC fails', async () => {
    const rpc = jest.fn().mockResolvedValue({ data: null, error: { message: 'boom' } });
    (resolveTeamTier as jest.Mock).mockResolvedValue(SubscriptionTier.PRO);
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
      data: [row('a', Feature.LEAGUE_MANAGEMENT, true), row('b', Feature.LEAGUE_MANAGEMENT, true)],
      error: null,
    });
    const features = await loadFeatures(dbWith(rpc), 'team', ids);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(features.get('a')?.has(Feature.LEAGUE_MANAGEMENT)).toBe(true);
    expect(features.get('c')?.size).toBe(0);
  });
});

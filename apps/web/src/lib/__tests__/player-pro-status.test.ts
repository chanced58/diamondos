import type { SupabaseClient } from '@supabase/supabase-js';
import { coverageLabel, readPlayerProStates, toPlayerProState } from '../player-pro-status';

const UID = '11111111-1111-4111-8111-111111111111';

describe('toPlayerProState', () => {
  it('should read a player who pays as own', () => {
    expect(toPlayerProState({ user_id: UID, is_pro: true, source: 'own', source_name: null, grace_until: null })).toEqual({
      isPro: true,
      source: 'own',
      sourceName: null,
      graceUntil: null,
    });
  });

  it('should carry the covering plan name for roster coverage', () => {
    expect(
      toPlayerProState({ user_id: UID, is_pro: true, source: 'roster', source_name: 'Eagles', grace_until: null }),
    ).toMatchObject({ isPro: true, source: 'roster', sourceName: 'Eagles' });
  });

  it('should carry the grace end for grace', () => {
    expect(
      toPlayerProState({ user_id: UID, is_pro: true, source: 'grace', source_name: null, grace_until: '2027-01-06T10:07:00Z' }),
    ).toMatchObject({ isPro: true, source: 'grace', graceUntil: '2027-01-06T10:07:00Z' });
  });

  it('should keep a player override that grants Pro', () => {
    expect(
      toPlayerProState({ user_id: UID, is_pro: true, source: 'override', source_name: null, grace_until: null }),
    ).toEqual({ isPro: true, source: 'override', sourceName: null, graceUntil: null });
  });

  it('should keep a player override that removes Pro as not Pro with its source', () => {
    expect(
      toPlayerProState({ user_id: UID, is_pro: false, source: 'override', source_name: null, grace_until: null }),
    ).toEqual({ isPro: false, source: 'override', sourceName: null, graceUntil: null });
  });

  it('should read a missing row as none', () => {
    expect(toPlayerProState(undefined)).toEqual({ isPro: false, source: 'none', sourceName: null, graceUntil: null });
  });

  it('should read an unknown source as none', () => {
    expect(
      toPlayerProState({ user_id: UID, is_pro: true, source: 'gift', source_name: null, grace_until: null }),
    ).toEqual({ isPro: false, source: 'none', sourceName: null, graceUntil: null });
  });
});

describe('readPlayerProStates', () => {
  function dbWith(rpc: jest.Mock): SupabaseClient {
    return { rpc } as unknown as SupabaseClient;
  }

  it('should ask player_pro_status in chunks of 200 and key the states by user', async () => {
    const ids = Array.from({ length: 450 }, (_, index) => `user-${index}`);
    const rpc = jest.fn(async (_name: string, args: { p_user_ids: string[] }) => ({
      data: args.p_user_ids.map((id) => ({ user_id: id, is_pro: id === 'user-7', source: id === 'user-7' ? 'roster' : 'none', source_name: null, grace_until: null })),
      error: null,
    }));

    const states = await readPlayerProStates(dbWith(rpc), ids);

    expect(rpc).toHaveBeenCalledTimes(3);
    expect(rpc.mock.calls.map(([, args]) => args.p_user_ids.length)).toEqual([200, 200, 50]);
    expect(rpc).toHaveBeenCalledWith('player_pro_status', expect.anything());
    expect(states.get('user-7')?.isPro).toBe(true);
    expect(states.get('user-8')?.isPro).toBe(false);
    expect(states.size).toBe(450);
  });

  it('should not call the database for no users', async () => {
    const rpc = jest.fn();
    expect((await readPlayerProStates(dbWith(rpc), [])).size).toBe(0);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('should throw when the status read fails', async () => {
    const rpc = jest.fn(async () => ({ data: null, error: { message: 'boom' } }));
    await expect(readPlayerProStates(dbWith(rpc), [UID])).rejects.toThrow('boom');
  });
});

describe('coverageLabel', () => {
  it('should name the plan covering a rostered player', () => {
    expect(coverageLabel({ isPro: true, source: 'roster', sourceName: 'Eagles', graceUntil: null })).toBe('Included with Eagles');
  });

  it('should mark a player in grace', () => {
    expect(coverageLabel({ isPro: true, source: 'grace', sourceName: null, graceUntil: '2027-01-06T10:07:00Z' })).toBe(
      'In roster grace',
    );
  });

  it('should mark Pro granted by an admin override', () => {
    expect(coverageLabel({ isPro: true, source: 'override', sourceName: null, graceUntil: null })).toBe(
      'Included by admin override',
    );
  });

  it('should mark Pro removed by an admin override', () => {
    expect(coverageLabel({ isPro: false, source: 'override', sourceName: null, graceUntil: null })).toBe(
      'Removed by admin override',
    );
  });

  it('should say nothing for a player who pays or has no Pro', () => {
    expect(coverageLabel({ isPro: true, source: 'own', sourceName: null, graceUntil: null })).toBeNull();
    expect(coverageLabel(undefined)).toBeNull();
  });
});

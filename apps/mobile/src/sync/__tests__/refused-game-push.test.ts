import { pushEventsIsolatingRefusedGames } from '../refused-game-push';
import type { ClockHoldPushResult } from '../clock-hold';

const event = (id: string, game_id: string) => ({ id, game_id });
const RLS = { code: '42501', message: 'new row violates row-level security policy for table "game_events"' };

/** A server that refuses any batch holding an event of a game in `refused`. */
function fakeServer(refused: string[], other?: { gameId: string; error: { code: string } }) {
  const pushed: string[][] = [];
  const push = jest.fn(async (rows: { id: string; game_id: string }[]): Promise<ClockHoldPushResult> => {
    pushed.push(rows.map((row) => row.id));
    if (rows.some((row) => refused.includes(row.game_id))) return { held: [], error: RLS };
    if (other && rows.some((row) => row.game_id === other.gameId)) return { held: [], error: other.error };
    return { held: [], error: null };
  });
  return { push, pushed };
}

describe('pushEventsIsolatingRefusedGames', () => {
  it('should push everything in one batch when the server accepts it', async () => {
    const { push } = fakeServer([]);
    const result = await pushEventsIsolatingRefusedGames([event('a1', 'a'), event('b1', 'b')], push);
    expect(result).toEqual({ held: [], error: null, refusedGameIds: [], importedGameIds: [] });
    expect(push).toHaveBeenCalledTimes(1);
  });

  it('should still upload the other games when one game is refused under RLS', async () => {
    const { push, pushed } = fakeServer(['gone']);
    const result = await pushEventsIsolatingRefusedGames(
      [event('gone1', 'gone'), event('a1', 'a'), event('a2', 'a'), event('b1', 'b')],
      push,
    );
    expect(result.error).toBeNull();
    expect(result.refusedGameIds).toEqual(['gone']);
    expect(pushed).toContainEqual(['a1', 'a2']);
    expect(pushed).toContainEqual(['b1']);
  });

  it('should return a non-RLS failure of a game instead of hiding it', async () => {
    const { push } = fakeServer(['gone'], { gameId: 'a', error: { code: '23505' } });
    const result = await pushEventsIsolatingRefusedGames([event('gone1', 'gone'), event('a1', 'a')], push);
    expect(result.error).toEqual({ code: '23505' });
  });

  it('should return any other bulk failure as it is, without retrying per game', async () => {
    const push = jest.fn(async (): Promise<ClockHoldPushResult> => ({ held: [], error: { code: '23505' } }));
    const result = await pushEventsIsolatingRefusedGames([event('a1', 'a'), event('b1', 'b')], push);
    expect(result).toEqual({ held: [], error: { code: '23505' }, refusedGameIds: [], importedGameIds: [] });
    expect(push).toHaveBeenCalledTimes(1);
  });

  it('should hold an imported game and still upload the others', async () => {
    const IMPORTED = { code: 'P0001', hint: 'game_imported' };
    const pushed: string[][] = [];
    const push = jest.fn(async (rows: { id: string; game_id: string }[]): Promise<ClockHoldPushResult> => {
      pushed.push(rows.map((row) => row.id));
      return { held: [], error: rows.some((row) => row.game_id === 'imp') ? IMPORTED : null };
    });
    const result = await pushEventsIsolatingRefusedGames(
      [event('i1', 'imp'), event('a1', 'a'), event('g1', 'gone')], push);
    expect(result).toEqual({ held: [], error: null, refusedGameIds: [], importedGameIds: ['imp'] });
    expect(pushed).toContainEqual(['a1']);
  });

  it('should keep an RLS refusal in refusedGameIds only', async () => {
    const { push } = fakeServer(['gone']);
    const result = await pushEventsIsolatingRefusedGames([event('g1', 'gone'), event('a1', 'a')], push);
    expect(result.refusedGameIds).toEqual(['gone']);
    expect(result.importedGameIds).toEqual([]);
  });
});

import { FREE_GAME_LIMIT } from '@baseball/shared';
import { fakeDb } from '../../__tests__/fake-db';
import { gameLimitRefusal, gameUsageText, loadGameUsage } from '../game-limit';

const TEAM = '11111111-1111-4111-8111-111111111111';

describe('gameLimitRefusal', () => {
  it('should name the limit and the full year', () => {
    expect(gameLimitRefusal({ code: 'P0001', message: 'x', hint: 'game_limit_reached', details: '2027' })).toEqual({
      ok: false,
      code: 'conflict',
      error: "This team's plan includes 10 games a year, and 2027 is full. Upgrade to add more.",
    });
  });

  it('should still refuse when the year is missing', () => {
    expect(gameLimitRefusal({ hint: 'game_limit_reached', details: null })).toEqual({
      ok: false,
      code: 'conflict',
      error: "This team's plan includes 10 games a year, and that year is full. Upgrade to add more.",
    });
  });

  it('should leave every other error to the caller', () => {
    expect(gameLimitRefusal({ code: 'P0001', hint: 'staff_limit_reached', details: '2027' })).toBeNull();
    expect(gameLimitRefusal({ code: '23505', message: 'duplicate' })).toBeNull();
    expect(gameLimitRefusal(null)).toBeNull();
    expect(gameLimitRefusal('game_limit_reached')).toBeNull();
  });
});

describe('loadGameUsage', () => {
  it('should report the games used in the year', async () => {
    const { db, calls } = fakeDb({ 'rpc.team_game_usage': { data: 7 } });
    expect(await loadGameUsage(db, TEAM, 2027)).toEqual({ used: 7, limit: FREE_GAME_LIMIT, year: 2027 });
    expect(calls[0].payload).toEqual({ p_team_id: TEAM, p_year: 2027 });
  });

  it('should report a year with no games', async () => {
    const { db } = fakeDb({ 'rpc.team_game_usage': { data: 0 } });
    expect(await loadGameUsage(db, TEAM, 2027)).toEqual({ used: 0, limit: 10, year: 2027 });
  });

  it('should answer null for a team with unlimited games', async () => {
    const { db } = fakeDb({ 'rpc.team_game_usage': { data: null } });
    expect(await loadGameUsage(db, TEAM, 2027)).toBeNull();
  });

  it('should log a failed read and answer null', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    const { db } = fakeDb({ 'rpc.team_game_usage': { error: { message: 'connection reset' } } });
    expect(await loadGameUsage(db, TEAM, 2027)).toBeNull();
    expect(log).toHaveBeenCalledWith(expect.stringContaining(TEAM), expect.anything());
    log.mockRestore();
  });
});

describe('gameUsageText', () => {
  it('should say how many games are used', () => {
    expect(gameUsageText({ used: 7, limit: 10, year: 2026 })).toBe('7 of 10 games used in 2026');
  });

  it('should suggest an upgrade once the year is full', () => {
    expect(gameUsageText({ used: 10, limit: 10, year: 2026 })).toBe('10 of 10 games used in 2026. Upgrade to add more.');
    expect(gameUsageText({ used: 14, limit: 10, year: 2026 })).toBe('14 of 10 games used in 2026. Upgrade to add more.');
  });
});

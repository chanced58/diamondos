import { EventType, HitType, PitchOutcome } from '@baseball/shared';
import { getCareerEventsForUser, type CareerEventRow } from '@baseball/database';
import { careerStatsGames, computeCareerStats } from '../stats/career-stats';
import { lineupContextsFromRows } from '../stats/lineups';

/** The real `game_events` columns (supabase/migrations/20260220000006_create_game_events.sql). */
const GAME_EVENT_TABLE_COLUMNS = new Set([
  'id', 'game_id', 'sequence_number', 'event_type', 'inning', 'is_top_of_inning',
  'payload', 'occurred_at', 'created_by', 'device_id', 'synced_at',
]);

type Row = Record<string, unknown>;

/**
 * A PostgREST stand-in that applies eq/in filters and range paging, and
 * records each table's selected columns. Any filter it doesn't implement
 * (an `or` on columns that don't exist, say) fails the test.
 */
function fakeDb(rows: Record<string, Row[]>, failTable?: string) {
  const selected: Record<string, string[]> = {};
  const db = {
    from(table: string) {
      let values = rows[table] ?? [];
      const query = {
        select(columns: string) {
          (selected[table] ??= []).push(columns);
          return query;
        },
        eq(key: string, value: unknown) { values = values.filter((row) => row[key] === value); return query; },
        in(key: string, list: unknown[]) { values = values.filter((row) => list.includes(row[key])); return query; },
        order() { return query; },
        range(from: number, to: number) { values = values.slice(from, to + 1); return query; },
        then(resolve: (result: unknown) => unknown) {
          if (table === failTable) {
            return Promise.resolve(resolve({ data: null, error: { message: 'boom' } }));
          }
          return Promise.resolve(resolve({ data: values, error: null }));
        },
      };
      return query;
    },
  };
  return { db, selected };
}

let sequence = 0;
function event(gameId: string, eventType: string, payload: Row, isTopOfInning: boolean, inning = 1): Row {
  sequence += 1;
  return {
    id: `evt-${sequence}`,
    game_id: gameId,
    sequence_number: sequence,
    event_type: eventType,
    inning,
    is_top_of_inning: isTopOfInning,
    payload,
    occurred_at: '2026-04-01T18:00:00Z',
    created_by: 'scorer',
    device_id: 'device',
    synced_at: '2026-04-01T18:00:00Z',
  };
}

/**
 * User 'user-1' owns two player rows: 'alice-a' on team A (in game-a's
 * lineup) and 'alice-b' on team B, who enters game-b from the bullpen with no
 * lineup row of her own.
 */
function careerRows(): Record<string, Row[]> {
  sequence = 0;
  return {
    players: [
      { id: 'alice-a', user_id: 'user-1', team_id: 'team-a' },
      { id: 'alice-b', user_id: 'user-1', team_id: 'team-b' },
      { id: 'bob', user_id: 'user-2', team_id: 'team-a' },
    ],
    player_team_memberships: [
      { id: 'm1', player_id: 'alice-a', team_id: 'team-a' },
      { id: 'm2', player_id: 'alice-b', team_id: 'team-b' },
    ],
    teams: [],
    games: [
      {
        id: 'game-a', team_id: 'team-a', season_id: 'season-a', status: 'completed',
        scheduled_at: '2026-04-01T18:00:00Z', location_type: 'home', neutral_home_team: null,
        teams: { id: 'team-a', name: 'Team A' }, seasons: { id: 'season-a', name: 'Spring 2026' },
      },
      {
        id: 'game-b', team_id: 'team-b', season_id: 'season-b', status: 'in_progress',
        scheduled_at: '2026-07-01T18:00:00Z', location_type: 'away', neutral_home_team: null,
        teams: [{ id: 'team-b', name: 'Team B' }], seasons: [{ id: 'season-b', name: 'Summer 2026' }],
      },
      // Scheduled with Alice in the lineup: nothing to count yet.
      {
        id: 'game-upcoming', team_id: 'team-a', season_id: 'season-a', status: 'scheduled',
        scheduled_at: '2026-08-01T18:00:00Z', location_type: 'home', neutral_home_team: null,
        teams: { id: 'team-a', name: 'Team A' }, seasons: { id: 'season-a', name: 'Spring 2026' },
      },
      // Team A game Alice sat out.
      {
        id: 'game-bench', team_id: 'team-a', season_id: 'season-a', status: 'completed',
        scheduled_at: '2026-04-08T18:00:00Z', location_type: 'home', neutral_home_team: null,
        teams: { id: 'team-a', name: 'Team A' }, seasons: { id: 'season-a', name: 'Spring 2026' },
      },
    ],
    game_lineups: [
      { id: 'l1', game_id: 'game-a', player_id: 'alice-a', batting_order: 1, is_guest: false, count_toward_stats: true },
      { id: 'l2', game_id: 'game-upcoming', player_id: 'alice-a', batting_order: 1, is_guest: false, count_toward_stats: true },
      { id: 'l3', game_id: 'game-bench', player_id: 'bob', batting_order: 1, is_guest: false, count_toward_stats: true },
    ],
    game_events: [
      // game-a, home: Alice bats in the bottom of the 1st.
      event('game-a', EventType.GAME_START, {}, true),
      event('game-a', EventType.INNING_CHANGE, {}, false),
      event('game-a', EventType.PITCH_THROWN, { pitcherId: 'opp-p', batterId: 'alice-a', outcome: PitchOutcome.IN_PLAY }, false),
      event('game-a', EventType.HIT, { pitcherId: 'opp-p', batterId: 'alice-a', hitType: HitType.DOUBLE }, false),
      // game-b, away: Alice relieves in the bottom of the 1st and strikes a batter out.
      event('game-b', EventType.GAME_START, {}, true),
      event('game-b', EventType.INNING_CHANGE, {}, false),
      event('game-b', EventType.PITCHING_CHANGE, { newPitcherId: 'alice-b', outgoingPitcherId: 'starter' }, false),
      event('game-b', EventType.PITCH_THROWN, { pitcherId: 'alice-b', batterId: 'opp-1', outcome: PitchOutcome.CALLED_STRIKE }, false),
      event('game-b', EventType.PITCH_THROWN, { pitcherId: 'alice-b', batterId: 'opp-1', outcome: PitchOutcome.SWINGING_STRIKE }, false),
      event('game-b', EventType.PITCH_THROWN, { pitcherId: 'alice-b', batterId: 'opp-1', outcome: PitchOutcome.SWINGING_STRIKE }, false),
      event('game-b', EventType.STRIKEOUT, { pitcherId: 'alice-b', batterId: 'opp-1' }, false),
      event('game-upcoming', EventType.GAME_START, {}, true),
      event('game-bench', EventType.HIT, { pitcherId: 'opp-p', batterId: 'bob', hitType: HitType.HOME_RUN }, false),
    ],
  };
}

describe('getCareerEventsForUser', () => {
  it("returns every event of the scored games the user's players appeared in, lineup or bullpen", async () => {
    const { db } = fakeDb(careerRows());

    const rows = await getCareerEventsForUser(db as never, 'user-1');

    expect([...new Set(rows.map((r) => r.gameId))]).toEqual(['game-a', 'game-b']);
    // Whole games, including events that name no player (inning changes).
    expect(rows.filter((r) => r.gameId === 'game-a')).toHaveLength(4);
    expect(rows.filter((r) => r.gameId === 'game-b')).toHaveLength(7);
  });

  it('finds a game the user appears in only through an imported GameChanger line', async () => {
    const data = careerRows();
    data.games.push({
      id: 'game-import', team_id: 'team-a', season_id: 'season-a', status: 'completed',
      scheduled_at: '2026-05-01T18:00:00Z', location_type: 'home', neutral_home_team: null,
      teams: { id: 'team-a', name: 'Team A' }, seasons: { id: 'season-a', name: 'Spring 2026' },
    });
    data.game_events.push(
      event('game-import', EventType.GAME_START, { imported: 'gamechanger', importId: 'imp-1' }, true),
      event('game-import', EventType.IMPORTED_GAME_SUMMARY, { source: 'gamechanger', importId: 'imp-1', ourSide: 'home' }, true),
      event('game-import', EventType.IMPORTED_PLAYER_LINE, { importId: 'imp-1', playerId: 'alice-a', batting: null }, true),
      event('game-import', EventType.GAME_END, { homeScore: 3, awayScore: 1 }, true),
    );
    const { db } = fakeDb(data);

    const rows = await getCareerEventsForUser(db as never, 'user-1');

    expect(rows.filter((r) => r.gameId === 'game-import')).toHaveLength(4);
  });

  it('maps each row to its raw event and its game, team and season', async () => {
    const { db } = fakeDb(careerRows());

    const rows = await getCareerEventsForUser(db as never, 'user-1');
    const hit = rows.find((r) => r.event.event_type === EventType.HIT);
    const relief = rows.find((r) => r.event.event_type === EventType.PITCHING_CHANGE);

    expect(hit).toMatchObject({
      gameId: 'game-a',
      seasonId: 'season-a',
      seasonName: 'Spring 2026',
      teamId: 'team-a',
      teamName: 'Team A',
      gameDate: '2026-04-01T18:00:00Z',
      locationType: 'home',
      neutralHomeTeam: null,
      event: {
        game_id: 'game-a',
        event_type: EventType.HIT,
        is_top_of_inning: false,
        payload: { batterId: 'alice-a', hitType: HitType.DOUBLE },
      },
    });
    // Embedded joins may come back as arrays.
    expect(relief).toMatchObject({ teamName: 'Team B', seasonName: 'Summer 2026', locationType: 'away' });
  });

  it('selects only columns game_events has', async () => {
    const { db, selected } = fakeDb(careerRows());

    await getCareerEventsForUser(db as never, 'user-1');

    const columns = (selected.game_events ?? []).flatMap((list) => list.split(',').map((c) => c.trim()));
    expect(columns.length).toBeGreaterThan(0);
    expect(columns.filter((c) => !GAME_EVENT_TABLE_COLUMNS.has(c))).toEqual([]);
  });

  it('reads every page of a long game', async () => {
    const data = careerRows();
    for (let i = 0; i < 1005; i++) {
      data.game_events.push(event('game-a', EventType.PICKOFF_ATTEMPT, { pitcherId: 'opp-p' }, false));
    }
    const { db } = fakeDb(data);

    const rows = await getCareerEventsForUser(db as never, 'user-1');

    expect(rows.filter((r) => r.gameId === 'game-a')).toHaveLength(4 + 1005);
  });

  it('returns nothing for a user with no player rows', async () => {
    const { db } = fakeDb(careerRows());

    await expect(getCareerEventsForUser(db as never, 'user-nobody')).resolves.toEqual([]);
  });

  it('fails loudly when the game_events read errors', async () => {
    const { db } = fakeDb(careerRows(), 'game_events');

    await expect(getCareerEventsForUser(db as never, 'user-1')).rejects.toThrow('boom');
  });
});

describe('computeCareerStats', () => {
  async function careerStats() {
    const data = careerRows();
    const { db } = fakeDb(data);
    const rows: CareerEventRow[] = await getCareerEventsForUser(db as never, 'user-1');
    const lineups = lineupContextsFromRows(careerStatsGames(rows), data.game_lineups as never);
    return computeCareerStats(rows, lineups, new Set(['alice-a', 'alice-b']), 'Alice', 'Ace');
  }

  it("combines the user's player rows into one career batting and pitching line", async () => {
    const { career } = await careerStats();

    expect(career.batting).toMatchObject({ plateAppearances: 1, atBats: 1, hits: 1, doubles: 1 });
    expect(career.pitching).toMatchObject({ totalPitches: 3, strikeouts: 1, inningsPitchedOuts: 1 });
  });

  it('splits lines by season and team, most recent first', async () => {
    const { seasons } = await careerStats();

    expect(seasons.map((s) => [s.teamName, s.seasonName])).toEqual([
      ['Team B', 'Summer 2026'],
      ['Team A', 'Spring 2026'],
    ]);
    expect(seasons[0].pitching?.strikeouts).toBe(1);
    expect(seasons[0].batting).toBeNull();
    expect(seasons[1].batting?.doubles).toBe(1);
    expect(seasons[1].pitching).toBeNull();
  });

  it("counts an automatic out toward the pitcher's innings", async () => {
    const data = careerRows();
    data.game_events.push(event('game-b', EventType.AUTOMATIC_OUT, { vacancyIndex: 0 }, false));
    const { db } = fakeDb(data);
    const rows = await getCareerEventsForUser(db as never, 'user-1');

    const { career } = computeCareerStats(rows, new Map(), new Set(['alice-a', 'alice-b']), 'Alice', 'Ace');

    expect(rows.some((r) => r.event.event_type === EventType.AUTOMATIC_OUT)).toBe(true);
    expect(career.pitching?.inningsPitchedOuts).toBe(2);
  });

  it('leaves out plays undone by a game reset', async () => {
    const data = careerRows();
    data.game_events.push(event('game-a', 'game_reset', {}, true));
    const { db } = fakeDb(data);
    const rows = await getCareerEventsForUser(db as never, 'user-1');

    const { career } = computeCareerStats(rows, new Map(), new Set(['alice-a', 'alice-b']), 'Alice', 'Ace');

    expect(career.batting).toBeNull();
    expect(career.pitching?.strikeouts).toBe(1);
  });
});

import type { GameEvent } from '@baseball/shared';
import { buildTeamGameSnapshot, type TeamGameLeagueInputs, type TeamGameRow } from '../team-games';
import { combinedOptOut } from '../player-merges';

let seq = 0;
function hit(gameId: string, batterId: string): GameEvent {
  return {
    game_id: gameId,
    sequence_number: seq++,
    event_type: 'hit',
    payload: { batterId, hitType: 'single' },
    is_top_of_inning: true,
  } as unknown as GameEvent;
}

function game(id: string, teamId: string, scheduledAt: string): TeamGameRow {
  return {
    id,
    team_id: teamId,
    opponent_team_id: null,
    home_score: 3,
    away_score: 1,
    location_type: 'home',
    neutral_home_team: null,
    status: 'completed',
    scheduled_at: scheduledAt,
  };
}

function inputs(over: Partial<TeamGameLeagueInputs>): TeamGameLeagueInputs {
  return {
    memberTeamIds: ['A', 'B'],
    opponentTeamIds: [],
    divisionOf: new Map(),
    teamNames: new Map([['A', 'Aces'], ['B', 'Bats']]),
    opponentNames: new Map(),
    games: [],
    events: [],
    lineupsByGameId: new Map(),
    players: [{ id: 'P', firstName: 'Pat', lastName: 'Player' }],
    optOut: new Map(),
    ...over,
  };
}

const build = (over: Partial<TeamGameLeagueInputs>) => buildTeamGameSnapshot(inputs(over), 'L', 'Spring 2026', 7);

describe('buildTeamGameSnapshot', () => {
  beforeEach(() => {
    seq = 0;
  });

  it('should give a traded player one team row per team and a season row under the team of his latest game', () => {
    const snapshot = build({
      games: [game('g1', 'A', '2026-04-01T18:00:00Z'), game('g2', 'B', '2026-04-08T18:00:00Z')],
      events: [hit('g1', 'P'), hit('g2', 'P')],
    });
    const teamRows = snapshot.players.filter((r) => r.scope === 'team');
    expect(teamRows.map((r) => r.team_id).sort()).toEqual(['A', 'B']);
    expect(teamRows.find((r) => r.team_id === 'A')?.stats.hits).toBe(1);
    const season = snapshot.players.filter((r) => r.scope === 'season');
    expect(season).toHaveLength(1);
    expect(season[0].team_id).toBe('B');
    expect(season[0].team_name).toBe('Bats');
    expect(season[0].stats.hits).toBe(2);
  });

  it('should place the season row by the latest game date, not event order', () => {
    const snapshot = build({
      games: [game('g1', 'A', '2026-04-01T18:00:00Z'), game('g2', 'B', '2026-04-08T18:00:00Z')],
      events: [hit('g2', 'P'), hit('g1', 'P')],
    });
    expect(snapshot.players.find((r) => r.scope === 'season')?.team_id).toBe('B');
  });

  it("should keep a released player's games", () => {
    const snapshot = build({
      games: [game('g1', 'A', '2026-04-01T18:00:00Z')],
      events: [hit('g1', 'P')],
      players: [{ id: 'P', firstName: 'Pat', lastName: 'Player' }],
    });
    expect(snapshot.players.filter((r) => r.player_id === 'P')).toHaveLength(2);
  });

  it("should compute team batting from the team's own games", () => {
    const snapshot = build({
      games: [game('g1', 'A', '2026-04-01T18:00:00Z'), game('g2', 'B', '2026-04-08T18:00:00Z')],
      events: [hit('g1', 'P'), hit('g1', 'P'), hit('g2', 'P')],
    });
    const teamA = snapshot.teamStats.find((t) => t.team_id === 'A');
    const teamB = snapshot.teamStats.find((t) => t.team_id === 'B');
    expect(teamA?.stats.teamAvg).toBe(1);
    expect(teamB?.stats.teamAvg).toBe(1);
    expect(snapshot.players.find((r) => r.scope === 'team' && r.team_id === 'A')?.stats.hits).toBe(2);
    expect(snapshot.players.find((r) => r.scope === 'team' && r.team_id === 'B')?.stats.hits).toBe(1);
  });

  it('should not credit opponent batters', () => {
    const snapshot = build({
      games: [game('g1', 'A', '2026-04-01T18:00:00Z')],
      events: [hit('g1', 'P'), hit('g1', 'opp-1')],
    });
    expect(snapshot.players.some((r) => r.player_id === 'opp-1')).toBe(false);
  });

  it('should leave guest-only identities off the snapshot', () => {
    const snapshot = build({
      games: [game('g1', 'A', '2026-04-01T18:00:00Z')],
      events: [hit('g1', 'P'), hit('g1', 'G')],
      players: [
        { id: 'P', firstName: 'Pat', lastName: 'Player' },
        { id: 'G', firstName: 'Gus', lastName: 'Guest', isGuestOnly: true },
      ],
    });
    expect(snapshot.players.some((r) => r.player_id === 'G')).toBe(false);
    expect(snapshot.players.some((r) => r.player_id === 'P')).toBe(true);
  });

  it('should use an appearance recovered from the lineup when choosing the season team', () => {
    const snapshot = build({
      games: [game('g1', 'A', '2026-04-01T18:00:00Z'), game('g2', 'B', '2026-04-08T18:00:00Z')],
      events: [hit('g1', 'P'), hit('g2', 'unknown-batter')],
      lineupsByGameId: new Map([['g2', { ourLineup: [{ playerId: 'P', battingOrder: 1 }], isHome: false }]]),
    });
    expect(snapshot.players.find((r) => r.scope === 'team' && r.team_id === 'B')?.stats.hits).toBe(1);
    expect(snapshot.players.find((r) => r.scope === 'season')?.team_id).toBe('B');
  });

  it("should not move the season row to a team's later game the player missed", () => {
    const snapshot = build({
      games: [
        game('g1', 'B', '2026-04-01T18:00:00Z'),
        game('g2', 'A', '2026-04-08T18:00:00Z'),
        game('g3', 'B', '2026-04-15T18:00:00Z'),
      ],
      events: [hit('g1', 'unknown-batter'), hit('g2', 'unknown-batter'), hit('g3', 'Q')],
      lineupsByGameId: new Map([
        ['g1', { ourLineup: [{ playerId: 'P', battingOrder: 1 }], isHome: false }],
        ['g2', { ourLineup: [{ playerId: 'P', battingOrder: 1 }], isHome: false }],
      ]),
      players: [
        { id: 'P', firstName: 'Pat', lastName: 'Player' },
        { id: 'Q', firstName: 'Quinn', lastName: 'Other' },
      ],
    });
    expect(snapshot.players.find((r) => r.scope === 'season' && r.player_id === 'P')?.team_id).toBe('A');
  });

  it('should seed standings for every member team', () => {
    const snapshot = build({ games: [game('g1', 'A', '2026-04-01T18:00:00Z')], events: [] });
    expect(snapshot.standings.map((s) => s.team_id).sort()).toEqual(['A', 'B']);
    expect(snapshot.standings.find((s) => s.team_id === 'A')?.wins).toBe(1);
  });
  describe('player combines', () => {
    const players = [
      { id: 'D', firstName: 'Bob', lastName: '' },
      { id: 'K', firstName: 'Robert', lastName: 'Smith' },
    ];
    const games = [game('g1', 'A', '2026-04-01T18:00:00Z'), game('g2', 'A', '2026-04-08T18:00:00Z')];

    it("should credit a combined duplicate's games to the kept player", () => {
      const snapshot = build({ games, players, events: [hit('g1', 'D'), hit('g2', 'K')], mergeMap: new Map([['D', 'K']]) });
      expect(snapshot.players.some((r) => r.player_id === 'D')).toBe(false);
      const team = snapshot.players.find((r) => r.scope === 'team' && r.player_id === 'K');
      const season = snapshot.players.find((r) => r.scope === 'season' && r.player_id === 'K');
      expect(team?.stats.hits).toBe(2);
      expect(team?.plate_appearances).toBe(2);
      expect(team?.stats.avg).toBe(1);
      expect(season?.stats.hits).toBe(2);
      expect(season?.first_name).toBe('Robert');
    });

    it('should leave team stats and standings unchanged by a combine', () => {
      const events = [hit('g1', 'D'), hit('g2', 'K')];
      const without = build({ games, players, events });
      seq = 0;
      const withMerge = build({ games, players, events, mergeMap: new Map([['D', 'K']]) });
      expect(withMerge.standings).toEqual(without.standings);
      expect(withMerge.teamStats).toEqual(without.teamStats);
    });

    it('should hide a combined line when the duplicate opted out', () => {
      const mergeMap = new Map([['D', 'K']]);
      const snapshot = build({
        games,
        players,
        events: [hit('g1', 'D'), hit('g2', 'K')],
        mergeMap,
        optOut: combinedOptOut(new Map([['D', true]]), mergeMap),
      });
      const rows = snapshot.players.filter((r) => r.player_id === 'K');
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.every((r) => r.public_opt_out)).toBe(true);
    });
  });
});

import {
  buildLeagueTeams,
  leagueOwnedIdSet,
  linkableTeamId,
  teamsForSeason,
  type LeagueTeam,
} from '../league-teams';

const member = (
  over: Partial<{ team_id: string | null; opponent_team_id: string | null; division_id: string | null; is_active: boolean }>,
) => ({ team_id: null, opponent_team_id: null, division_id: null, is_active: true, ...over });

describe('buildLeagueTeams', () => {
  const input = {
    members: [
      member({ team_id: 'a', division_id: 'd1' }),
      member({ opponent_team_id: 'o1' }),
      member({ team_id: 'b', is_active: false }),
      member({ team_id: 'c', is_active: false }),
    ],
    appTeams: [
      { id: 'a', name: 'zebras', logo_url: 'a.png' },
      { id: 'b', name: 'Bears', logo_url: null },
      { id: 'c', name: 'Cubs', logo_url: null },
    ],
    leagueOwnedTeams: [{ id: 'o1', name: 'Aces', logo_url: null }],
    snapshotTeams: [
      { team_id: 'b', opponent_team_id: null, team_name: 'Bears' },
      { team_id: null, opponent_team_id: 'hist', team_name: 'Old Timers' },
      { team_id: null, opponent_team_id: 'o1', team_name: 'Aces' },
    ],
  };

  it('keeps active members and inactive members with a snapshot row, drops the rest', () => {
    const teams = buildLeagueTeams(input);
    expect(teams.map((t) => t.id)).toEqual(['o1', 'b', 'a']);
    expect(teams.find((t) => t.id === 'c')).toBeUndefined();
  });

  it('excludes a snapshot opponent team that is not league-owned', () => {
    expect(buildLeagueTeams(input).find((t) => t.id === 'hist')).toBeUndefined();
  });

  it('sets kind, logo, division and active flag', () => {
    const teams = buildLeagueTeams(input);
    expect(teams.find((t) => t.id === 'a')).toEqual({
      id: 'a', kind: 'team', name: 'zebras', logoUrl: 'a.png', divisionId: 'd1', isActiveMember: true,
    });
    expect(teams.find((t) => t.id === 'o1')?.kind).toBe('opponent_team');
    expect(teams.find((t) => t.id === 'b')?.isActiveMember).toBe(false);
  });

  it('names a snapshot-only app team from the snapshot when teams has no row', () => {
    const teams = buildLeagueTeams({
      members: [],
      appTeams: [],
      leagueOwnedTeams: [],
      snapshotTeams: [{ team_id: 'gone', opponent_team_id: null, team_name: 'Gone Team' }],
    });
    expect(teams).toEqual([
      { id: 'gone', kind: 'team', name: 'Gone Team', logoUrl: null, divisionId: null, isActiveMember: false },
    ]);
  });
});

describe('teamsForSeason', () => {
  const mk = (id: string, isActiveMember: boolean): LeagueTeam => ({
    id, kind: 'team', name: id, logoUrl: null, divisionId: null, isActiveMember,
  });
  const teams = [mk('a', true), mk('b', false), mk('c', false)];

  it('current season: standings teams plus active members', () => {
    expect(teamsForSeason(teams, new Map([['b', null]]), true).map((t) => t.id)).toEqual(['a', 'b']);
  });

  it('past season: only standings teams', () => {
    expect(teamsForSeason(teams, new Map([['b', null]]), false).map((t) => t.id)).toEqual(['b']);
  });

  it("groups by the season row's division (none when the row has none), else the member's own", () => {
    const moved: LeagueTeam[] = [
      { ...mk('a', true), divisionId: 'south' },
      { ...mk('b', true), divisionId: 'south' },
      { ...mk('c', true), divisionId: 'south' },
    ];
    const out = teamsForSeason(moved, new Map<string, string | null>([['a', 'north'], ['b', null]]), true);
    expect(out.map((t) => [t.id, t.divisionId])).toEqual([['a', 'north'], ['b', null], ['c', 'south']]);
  });
});

describe('linkableTeamId', () => {
  it('returns team_id when set', () => {
    expect(linkableTeamId({ team_id: 'a', opponent_team_id: null }, new Set())).toBe('a');
  });
  it('returns a league-owned opponent team id', () => {
    expect(linkableTeamId({ team_id: null, opponent_team_id: 'o' }, new Set(['o']))).toBe('o');
  });
  it('returns null for historical teams and empty rows', () => {
    expect(linkableTeamId({ team_id: null, opponent_team_id: 'h' }, new Set(['o']))).toBeNull();
    expect(linkableTeamId({ team_id: null, opponent_team_id: null }, new Set())).toBeNull();
  });
});

describe('leagueOwnedIdSet', () => {
  it('holds only opponent-team ids', () => {
    const set = leagueOwnedIdSet([
      { id: 'a', kind: 'team', name: 'a', logoUrl: null, divisionId: null, isActiveMember: true },
      { id: 'o', kind: 'opponent_team', name: 'o', logoUrl: null, divisionId: null, isActiveMember: true },
    ]);
    expect([...set]).toEqual(['o']);
  });
});

import { buildPlayerAssignments, type PlayerAssignmentInput } from '../assignments';

const base: PlayerAssignmentInput = {
  leagues: [
    { id: 'north', name: 'North' },
    { id: 'south', name: 'South' },
  ],
  memberTeams: [{ leagueId: 'north', teamId: 'eagles', teamName: 'Eagles' }],
  memberships: [],
  registrations: [],
  players: [{ id: 'p1', firstName: 'Ann', lastName: 'Lee', userId: null }],
  proUserIds: new Set(),
};

describe('buildPlayerAssignments', () => {
  it('shows a player on a member team who is not registered', () => {
    const rows = buildPlayerAssignments({ ...base, memberships: [{ playerId: 'p1', teamId: 'eagles', jerseyNumber: '7' }] });
    expect(rows).toEqual([
      expect.objectContaining({ playerId: 'p1', leagueName: 'North', teamId: 'eagles', teamName: 'Eagles', jerseyNumber: '7' }),
    ]);
  });

  it('shows a registered player with no team as Unassigned', () => {
    const rows = buildPlayerAssignments({ ...base, registrations: [{ playerId: 'p1', leagueId: 'north' }] });
    expect(rows).toEqual([expect.objectContaining({ leagueId: 'north', teamId: null, teamName: null, jerseyNumber: null })]);
  });

  it('shows a team that belongs to two leagues once in each', () => {
    const rows = buildPlayerAssignments({
      ...base,
      memberTeams: [...base.memberTeams, { leagueId: 'south', teamId: 'eagles', teamName: 'Eagles' }],
      memberships: [{ playerId: 'p1', teamId: 'eagles', jerseyNumber: null }],
    });
    expect(rows.map((r) => [r.leagueName, r.teamName])).toEqual([
      ['North', 'Eagles'],
      ['South', 'Eagles'],
    ]);
  });

  it('shows a player registered in two leagues on a team in one only', () => {
    const rows = buildPlayerAssignments({
      ...base,
      registrations: [
        { playerId: 'p1', leagueId: 'north' },
        { playerId: 'p1', leagueId: 'south' },
      ],
      memberships: [{ playerId: 'p1', teamId: 'eagles', jerseyNumber: null }],
    });
    expect(rows.map((r) => [r.leagueName, r.teamName])).toEqual([
      ['North', 'Eagles'],
      ['South', null],
    ]);
  });

  it('ignores a membership on a team outside the leagues', () => {
    const rows = buildPlayerAssignments({ ...base, memberships: [{ playerId: 'p1', teamId: 'elsewhere', jerseyNumber: '1' }] });
    expect(rows).toEqual([]);
  });

  it('shows the first team by name when a player holds two on one league', () => {
    const rows = buildPlayerAssignments({
      ...base,
      memberTeams: [
        { leagueId: 'north', teamId: 'z', teamName: 'Zephyrs' },
        { leagueId: 'north', teamId: 'a', teamName: 'Aces' },
      ],
      memberships: [
        { playerId: 'p1', teamId: 'z', jerseyNumber: '1' },
        { playerId: 'p1', teamId: 'a', jerseyNumber: '2' },
      ],
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ teamName: 'Aces', jerseyNumber: '2' });
  });

  it('marks Pro only when the player account holds a Pro subscription', () => {
    const rows = buildPlayerAssignments({
      ...base,
      players: [
        { id: 'p1', firstName: 'Ann', lastName: 'Lee', userId: 'u1' },
        { id: 'p2', firstName: 'Bo', lastName: 'Lee', userId: 'u2' },
        { id: 'p3', firstName: 'Cy', lastName: 'Lee', userId: null },
      ],
      registrations: ['p1', 'p2', 'p3'].map((playerId) => ({ playerId, leagueId: 'north' })),
      proUserIds: new Set(['u1']),
    });
    expect(rows.map((r) => [r.playerId, r.isPro])).toEqual([
      ['p1', true],
      ['p2', false],
      ['p3', false],
    ]);
  });

  it('sorts by last name, then first name', () => {
    const rows = buildPlayerAssignments({
      ...base,
      players: [
        { id: 'p1', firstName: 'Ann', lastName: 'Zane', userId: null },
        { id: 'p2', firstName: 'Bo', lastName: 'Adams', userId: null },
        { id: 'p3', firstName: 'Al', lastName: 'Adams', userId: null },
      ],
      registrations: ['p1', 'p2', 'p3'].map((playerId) => ({ playerId, leagueId: 'north' })),
    });
    expect(rows.map((r) => r.name)).toEqual(['Al Adams', 'Bo Adams', 'Ann Zane']);
  });
});

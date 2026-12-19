import {
  describeCreateOpponentTeamError,
  isOpponentPitcherChoiceComplete,
  resolveOpponentStartingPitcher,
  type ResolveOpponentPitcherDeps,
} from '../opponent-starting-pitcher';

function deps(overrides: Partial<ResolveOpponentPitcherDeps> = {}): ResolveOpponentPitcherDeps {
  return {
    opponentTeamId: 'opp-team',
    leagueGameId: null,
    opponentName: 'Tigers',
    addLocalPitcher: jest.fn(async () => ({ ok: true as const, opponentPlayerId: 'new-pitcher' })),
    createOpponentTeam: jest.fn(async () => 'created-team'),
    describeCreateTeamError: describeCreateOpponentTeamError,
    ...overrides,
  };
}

const newPitcher = { kind: 'new' as const, firstName: 'Sam', lastName: 'Lee', jerseyNumber: '12' };

describe('isOpponentPitcherChoiceComplete', () => {
  it('should be incomplete with no choice', () => {
    expect(isOpponentPitcherChoiceComplete(null, false)).toBe(false);
  });

  it('should accept a roster pick', () => {
    expect(isOpponentPitcherChoiceComplete({ kind: 'roster', opponentPlayerId: 'p1' }, false)).toBe(true);
  });

  it('should accept a new pitcher known only by jersey number', () => {
    expect(
      isOpponentPitcherChoiceComplete({ kind: 'new', firstName: ' ', lastName: '', jerseyNumber: '7' }, false),
    ).toBe(true);
  });

  it('should refuse a blank new pitcher outside a league game', () => {
    expect(isOpponentPitcherChoiceComplete({ kind: 'new', firstName: '', lastName: '', jerseyNumber: '' }, false)).toBe(
      false,
    );
  });

  it('should accept an unknown pitcher on a league game', () => {
    expect(isOpponentPitcherChoiceComplete({ kind: 'new', firstName: '', lastName: '', jerseyNumber: '' }, true)).toBe(
      true,
    );
  });
});

describe('resolveOpponentStartingPitcher', () => {
  it('should use a roster pick as is', async () => {
    const d = deps();
    await expect(resolveOpponentStartingPitcher({ kind: 'roster', opponentPlayerId: 'p9' }, d)).resolves.toEqual({
      ok: true,
      opponentPlayerId: 'p9',
    });
    expect(d.addLocalPitcher).not.toHaveBeenCalled();
  });

  it('should save a new pitcher on the device under their team', async () => {
    const d = deps();
    await expect(resolveOpponentStartingPitcher(newPitcher, d)).resolves.toEqual({
      ok: true,
      opponentPlayerId: 'new-pitcher',
    });
    expect(d.addLocalPitcher).toHaveBeenCalledWith({
      opponentTeamId: 'opp-team',
      firstName: 'Sam',
      lastName: 'Lee',
      jerseyNumber: '12',
    });
    expect(d.createOpponentTeam).not.toHaveBeenCalled();
  });

  it("should add a new pitcher on a league game as an unknown player of it", async () => {
    const d = deps({ leagueGameId: 'lg-1' });
    await resolveOpponentStartingPitcher(newPitcher, d);
    expect(d.addLocalPitcher).toHaveBeenCalledWith(expect.objectContaining({ placeholderGameId: 'lg-1' }));
  });

  it('should create their team first when the game has none', async () => {
    const d = deps({ opponentTeamId: null });
    await resolveOpponentStartingPitcher(newPitcher, d);
    expect(d.createOpponentTeam).toHaveBeenCalledWith('Tigers');
    expect(d.addLocalPitcher).toHaveBeenCalledWith(expect.objectContaining({ opponentTeamId: 'created-team' }));
  });

  it('should explain that creating their team needs a connection when offline', async () => {
    const d = deps({
      opponentTeamId: null,
      createOpponentTeam: jest.fn(async () => {
        throw Object.assign(new Error('Network request failed'), { kind: 'offline' });
      }),
    });
    const result = await resolveOpponentStartingPitcher(newPitcher, d);
    expect(result).toEqual({ ok: false, message: expect.stringContaining('Connect and try again') });
    expect(d.addLocalPitcher).not.toHaveBeenCalled();
  });

  it('should not create a team for a league game whose roster is missing', async () => {
    const d = deps({ opponentTeamId: null, leagueGameId: 'lg-1' });
    const result = await resolveOpponentStartingPitcher(newPitcher, d);
    expect(result.ok).toBe(false);
    expect(d.createOpponentTeam).not.toHaveBeenCalled();
  });

  it('should refuse to create a team for a game with no opponent name', async () => {
    const d = deps({ opponentTeamId: null, opponentName: '  ' });
    const result = await resolveOpponentStartingPitcher(newPitcher, d);
    expect(result).toEqual({ ok: false, message: 'Set the opponent on this game before starting it.' });
  });

  it('should pass on a refused local save', async () => {
    const d = deps({ addLocalPitcher: jest.fn(async () => ({ ok: false as const, message: 'Enter a name or a jersey number.' })) });
    await expect(resolveOpponentStartingPitcher(newPitcher, d)).resolves.toEqual({
      ok: false,
      message: 'Enter a name or a jersey number.',
    });
  });
});

import {
  describeAddPitcherError,
  isOpponentPitcherChoiceComplete,
  resolveOpponentStartingPitcher,
  type ResolveOpponentPitcherDeps,
} from '../opponent-starting-pitcher';

function deps(overrides: Partial<ResolveOpponentPitcherDeps> = {}): ResolveOpponentPitcherDeps {
  return {
    opponentTeamId: 'opp-team',
    leagueGameId: null,
    canWriteOpponentRoster: true,
    addLocalPitcher: jest.fn(async () => ({ ok: true as const, opponentPlayerId: 'new-pitcher' })),
    addServerPitcher: jest.fn(async () => 'server-pitcher'),
    describeServerError: describeAddPitcherError,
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
    expect(d.addServerPitcher).not.toHaveBeenCalled();
  });

  it("should save a coach's new pitcher on the device under their team", async () => {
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
    expect(d.addServerPitcher).not.toHaveBeenCalled();
  });

  it('should add a new pitcher on a league game on the device as an unknown player of it, for any scorer', async () => {
    const d = deps({ leagueGameId: 'lg-1', canWriteOpponentRoster: false });
    await resolveOpponentStartingPitcher(newPitcher, d);
    expect(d.addLocalPitcher).toHaveBeenCalledWith(expect.objectContaining({ placeholderGameId: 'lg-1' }));
    expect(d.addServerPitcher).not.toHaveBeenCalled();
  });

  it("should add a scorekeeper's new pitcher on a regular game through the server", async () => {
    const d = deps({ canWriteOpponentRoster: false });
    await expect(resolveOpponentStartingPitcher(newPitcher, d)).resolves.toEqual({
      ok: true,
      opponentPlayerId: 'server-pitcher',
    });
    expect(d.addServerPitcher).toHaveBeenCalledWith({ firstName: 'Sam', lastName: 'Lee', jerseyNumber: '12' });
    expect(d.addLocalPitcher).not.toHaveBeenCalled();
  });

  it('should add a new pitcher through the server when the game has no opponent team yet', async () => {
    const d = deps({ opponentTeamId: null });
    await resolveOpponentStartingPitcher(newPitcher, d);
    expect(d.addServerPitcher).toHaveBeenCalled();
    expect(d.addLocalPitcher).not.toHaveBeenCalled();
  });

  it('should explain that the server add needs a connection when offline', async () => {
    const d = deps({
      opponentTeamId: null,
      addServerPitcher: jest.fn(async () => {
        throw Object.assign(new Error('Network request failed'), { kind: 'offline' });
      }),
    });
    const result = await resolveOpponentStartingPitcher(newPitcher, d);
    expect(result).toEqual({ ok: false, message: expect.stringContaining('Connect and try again') });
  });

  it("should pass on the server's refusal", async () => {
    const d = deps({
      canWriteOpponentRoster: false,
      addServerPitcher: jest.fn(async () => {
        throw Object.assign(new Error('Set the opponent on this game before starting it.'), { kind: 'conflict' });
      }),
    });
    await expect(resolveOpponentStartingPitcher(newPitcher, d)).resolves.toEqual({
      ok: false,
      message: 'Set the opponent on this game before starting it.',
    });
  });

  it('should not go to the server for a league game whose roster is missing', async () => {
    const d = deps({ opponentTeamId: null, leagueGameId: 'lg-1' });
    const result = await resolveOpponentStartingPitcher(newPitcher, d);
    expect(result.ok).toBe(false);
    expect(d.addServerPitcher).not.toHaveBeenCalled();
  });

  it('should pass on a refused local save', async () => {
    const d = deps({ addLocalPitcher: jest.fn(async () => ({ ok: false as const, message: 'Enter a name or a jersey number.' })) });
    await expect(resolveOpponentStartingPitcher(newPitcher, d)).resolves.toEqual({
      ok: false,
      message: 'Enter a name or a jersey number.',
    });
  });
});

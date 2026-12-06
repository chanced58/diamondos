import { findSameNamePlayer, findSimilarTeam, sameNamePlayers, teamNameWords } from '../team-matching';

const t = (name: string) => ({ name });

describe('teamNameWords', () => {
  it('lowercases, drops punctuation and a leading "the"', () => {
    expect(teamNameWords('The Rockford  Tigers!')).toEqual(['rockford', 'tigers']);
    expect(teamNameWords('')).toEqual([]);
  });
});

describe('findSimilarTeam', () => {
  it('matches when one name holds every word of the other', () => {
    const tigers = t('Rockford Tigers');
    expect(findSimilarTeam('Tigers', [tigers, t('Comets')], [])).toBe(tigers);
    const short = t('Tigers');
    expect(findSimilarTeam('Rockford Tigers', [short], [])).toBe(short);
  });

  it('matches a name a couple of letters off', () => {
    const team = t('Rockford Tigers');
    expect(findSimilarTeam('Rockford Tigres', [team], [])).toBe(team);
    expect(findSimilarTeam('Rockford Lions', [team], [])).toBeNull();
  });

  it('does not count short words or short names', () => {
    expect(findSimilarTeam('A s', [t('A s Baseball')], [])).toBeNull();
    expect(findSimilarTeam('Cubs', [t('Cats')], [])).toBeNull();
  });

  it('suggests nothing when two league teams are equally similar', () => {
    expect(findSimilarTeam('Tigers', [t('Rockford Tigers'), t('Elgin Tigers')], [])).toBeNull();
  });

  it('prefers one similar league team over a similar historical team', () => {
    const league = t('Rockford Tigers');
    expect(findSimilarTeam('Tigers', [league], [t('Old Tigers')])).toBe(league);
  });

  it('falls back to exactly one similar historical team', () => {
    const old = t('Old Tigers');
    expect(findSimilarTeam('Tigers', [t('Comets')], [old])).toBe(old);
    expect(findSimilarTeam('Tigers', [], [old, t('Elgin Tigers')])).toBeNull();
  });

  it('never matches rows with no team', () => {
    expect(findSimilarTeam('', [t('Comets')], [t('Rockets')])).toBeNull();
  });
});

describe('findSameNamePlayer', () => {
  const p = (firstName: string, lastName: string, jerseyNumber: number | null = null) => ({
    firstName,
    lastName,
    jerseyNumber,
  });

  it('finds the one player with the same first and last name, ignoring case and accents', () => {
    const ada = p('Ada', 'Lovelace', 5);
    expect(findSameNamePlayer(p('ADA', 'lovelace'), [ada, p('Alan', 'Turing')])).toBe(ada);
    expect(findSameNamePlayer(p('José', 'Diaz'), [p('Jose', 'Díaz')])).not.toBeNull();
  });

  it('breaks a tie by jersey, else finds nobody', () => {
    const five = p('Ada', 'Lovelace', 5);
    expect(findSameNamePlayer(p('Ada', 'Lovelace', 5), [five, p('Ada', 'Lovelace', 9)])).toBe(five);
    expect(findSameNamePlayer(p('Ada', 'Lovelace', 7), [five, p('Ada', 'Lovelace', 9)])).toBeNull();
    expect(findSameNamePlayer(p('Ada', 'Lovelace'), [five, p('Ada', 'Lovelace', 9)])).toBeNull();
  });

  it('needs both names', () => {
    expect(findSameNamePlayer(p('', 'Lovelace'), [p('', 'Lovelace')])).toBeNull();
    expect(findSameNamePlayer(p('Ada', 'Lovelace'), [p('Ada', 'Byron')])).toBeNull();
  });
});

describe('sameNamePlayers', () => {
  const p = (firstName: string, lastName: string, jerseyNumber: number | null = null) => ({
    firstName,
    lastName,
    jerseyNumber,
  });

  it('should list every player with the same first and last name, ignoring case and accents', () => {
    const players = [p('Ada', 'Lovelace', 7), p('ADA', 'lovelace', 8), p('José', 'Ruiz'), p('Grace', 'Hopper')];
    expect(sameNamePlayers(p('ada', 'Lovelace'), players)).toEqual([players[0], players[1]]);
    expect(sameNamePlayers(p('Jose', 'Ruiz'), players)).toEqual([players[2]]);
  });

  it('should list nobody without both names', () => {
    expect(sameNamePlayers(p('', 'Lovelace'), [p('', 'Lovelace')])).toEqual([]);
  });
});

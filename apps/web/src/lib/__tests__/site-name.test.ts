import { currentSiteName } from '../site-name';

describe('currentSiteName', () => {
  it.each(['DiamondOS', 'Diamond OS', 'diamondos', ' Baseball Coaches App ', 'BaseballCoachesApp'])(
    'displays InningLink for the former brand %s',
    (name) => {
      expect(currentSiteName(name)).toBe('InningLink');
    },
  );

  it.each(['InningLink', 'Boise Baseball League'])('preserves the configured name %s', (name) => {
    expect(currentSiteName(name)).toBe(name);
  });
});

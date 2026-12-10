import { publicPlayerPageHref } from '../public-page-href';

describe('publicPlayerPageHref', () => {
  it("should link a league admin to the player's public page", () => {
    expect(publicPlayerPageHref({ isLeagueAdmin: true, seat: { slug: 'metro' } }, 'k1')).toBe('/l/metro/player/k1');
  });

  it('should give a league manager no link', () => {
    expect(publicPlayerPageHref({ isLeagueAdmin: false, seat: { slug: 'metro' } }, 'k1')).toBeNull();
  });

  it('should give no link when the league has no site slug', () => {
    expect(publicPlayerPageHref({ isLeagueAdmin: true, seat: { slug: null } }, 'k1')).toBeNull();
  });
});

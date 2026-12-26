import { authLinkDestination, RESET_PASSWORD_PATH, safeNextPath } from '../safe-next-path';

describe('safeNextPath', () => {
  it('should keep a same-site path', () => {
    expect(safeNextPath('/teams/t1/schedule?x=1')).toBe('/teams/t1/schedule?x=1');
  });

  it.each([
    ['//evil.example'],
    ['/\\evil.example'],
    ['/\t/evil.example'],
    ['/\n/evil.example'],
    ['/dashboard\u007f'],
    ['https://evil.example'],
    [''],
    [null],
    [42],
  ])(
    'should fall back for %p',
    (raw) => {
      expect(safeNextPath(raw)).toBe('/dashboard');
    },
  );
});

describe('authLinkDestination', () => {
  it('should send a recovery link with no next to the set-password page', () => {
    expect(authLinkDestination(null, 'recovery')).toBe(RESET_PASSWORD_PATH);
  });

  it('should keep a recovery link’s own next', () => {
    expect(authLinkDestination('/players/me', 'recovery')).toBe('/players/me');
  });

  it('should send other links to the dashboard by default', () => {
    expect(authLinkDestination(null, 'magiclink')).toBe('/dashboard');
  });
});

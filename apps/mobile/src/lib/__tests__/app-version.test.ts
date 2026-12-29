import { versionLabel } from '../app-version';

describe('versionLabel', () => {
  it('should add the build number when the build has one', () => {
    expect(versionLabel('1.3.9', '57')).toBe('1.3.9 (build 57)');
  });

  it('should leave out a missing build number and say when the version is unknown', () => {
    expect(versionLabel('1.3.9', null)).toBe('1.3.9');
    expect(versionLabel(null, null)).toBe('Unknown');
  });
});

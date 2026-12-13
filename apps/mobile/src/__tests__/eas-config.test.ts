// eslint-disable-next-line @typescript-eslint/no-var-requires
const easConfig = require('../../eas.json');

const UNPINNED_IMAGE = /^(latest|default|auto|sdk-)/;

describe('eas.json build profiles', () => {
  it('should build an internal Android APK from the preview profile', () => {
    expect(easConfig.build.preview.distribution).toBe('internal');
    expect(easConfig.build.preview.android.buildType).toBe('apk');
  });

  it('should give the preview profile the production EAS environment', () => {
    expect(easConfig.build.preview.environment).toBe('production');
  });

  it('should build an Android App Bundle from the production profile', () => {
    expect(easConfig.build.production.android.buildType).toBe('app-bundle');
  });

  it.each(['preview', 'production'])('should pin the %s Android build image', (profile) => {
    const image = easConfig.build[profile].android.image;
    expect(typeof image).toBe('string');
    expect(image).not.toMatch(UNPINNED_IMAGE);
  });

  it('should leave the iOS build image unchanged', () => {
    expect(easConfig.build.production.ios.image).toBe('macos-tahoe-26.5-xcode-26.6');
  });
});

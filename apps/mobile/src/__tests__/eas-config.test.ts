export {};

// eslint-disable-next-line @typescript-eslint/no-var-requires
const easConfig = require('../../eas.json');

// eslint-disable-next-line @typescript-eslint/no-var-requires
const appConfig = require('../../app.json');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const mobilePackage = require('../../package.json');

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

  // Expo's SDK 57 Android image (JDK 17, NDK r27b = 27.1.12297006, React Native 0.86's ndkVersion).
  it.each(['preview', 'production'])('should build %s Android on the SDK 57 image', (profile) => {
    expect(easConfig.build[profile].android.image).toBe('ubuntu-26.04-jdk-17-ndk-r27b-sdk-57');
  });

  it('should build iOS on the pinned Xcode 27.2 image', () => {
    const image = easConfig.build.production.ios.image;
    expect(image).toBe('macos-tahoe-26.6-xcode-27.2');
    expect(image).not.toMatch(UNPINNED_IMAGE);
  });
});

describe('over-the-air updates', () => {
  it.each(['preview', 'production'])('should give %s builds their own update channel', (profile) => {
    expect(easConfig.build[profile].channel).toBe(profile);
  });

  it("should check this app's own EAS project for updates", () => {
    const { updates, extra } = appConfig.expo;
    expect(updates.url).toBe(`https://u.expo.dev/${extra.eas.projectId}`);
  });

  // A policy here would replace the runtime version app.config.js makes from native-runtime.json.
  it('should leave the runtime version to app.config.js', () => {
    expect(appConfig.expo.runtimeVersion).toBeUndefined();
  });

  it('should have an APK for real use that follows production, not preview', () => {
    const { channel, ...profile } = easConfig.build['production-apk'];
    expect(profile).toEqual({ extends: 'production', distribution: 'internal', android: { buildType: 'apk' } });
    expect(channel).toBeUndefined();
  });

  it('should check the native runtime in every EAS build, before prebuild', () => {
    expect(mobilePackage.scripts.postinstall).toBe('node scripts/native-runtime.js check-build');
  });
});

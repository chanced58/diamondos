// eslint-disable-next-line @typescript-eslint/no-var-requires
const appConfig = require('../../app.json');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { withInfoPlist } = require('expo/config-plugins');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const withSingleWindowScene = require('../../plugins/with-single-window-scene');

const { setSingleWindow } = withSingleWindowScene;

/**
 * Apps built with the iOS 27 SDK must use the UIKit scene life cycle, or iOS 27
 * stops them at launch. Expo's build-properties `ios.enableSceneSupport` turns it
 * on; our own plugin keeps the app to one window, since a second iPad window
 * would start a second React instance on the same WatermelonDB file.
 */
type PluginEntry = string | [string, Record<string, unknown>];

const plugins: PluginEntry[] = appConfig.expo.plugins;

function pluginName(entry: PluginEntry): string {
  return Array.isArray(entry) ? entry[0] : entry;
}

describe('iOS scene life cycle', () => {
  it('should turn on the iOS scene life cycle', () => {
    const buildProperties = plugins.find((entry) => pluginName(entry) === 'expo-build-properties');
    expect(Array.isArray(buildProperties)).toBe(true);
    const options = (buildProperties as [string, { ios?: { enableSceneSupport?: boolean } }])[1];
    expect(options.ios?.enableSceneSupport).toBe(true);
  });

  it('should keep the app to one window', () => {
    const result = setSingleWindow({
      UIApplicationSceneManifest: {
        UIApplicationSupportsMultipleScenes: true,
        UISceneConfigurations: { x: 1 },
      },
    });

    expect(result.UIApplicationSceneManifest.UIApplicationSupportsMultipleScenes).toBe(false);
    expect(result.UIApplicationSceneManifest.UISceneConfigurations).toEqual({ x: 1 });
  });

  it("should keep one window after Expo's earlier-listed plugin writes the scene manifest", async () => {
    // Stands in for expo-build-properties, listed (so applied) before our plugin.
    let config = withInfoPlist(
      { name: 'app', slug: 'app' },
      (inner: { modResults: Record<string, unknown> }) => {
        inner.modResults.UIApplicationSceneManifest = {
          UIApplicationSupportsMultipleScenes: true,
          UISceneConfigurations: { x: 1 },
        };
        return inner;
      },
    );
    config = withSingleWindowScene(config);

    const result = await config.mods.ios.infoPlist({
      ...config,
      modResults: {},
      modRequest: {
        platform: 'ios',
        modName: 'infoPlist',
        projectRoot: '/',
        platformProjectRoot: '/ios',
        introspect: true,
      },
    });

    expect(result.modResults.UIApplicationSceneManifest).toEqual({
      UIApplicationSupportsMultipleScenes: false,
      UISceneConfigurations: { x: 1 },
    });
  });

  it('should list the single-window plugin after expo-build-properties', () => {
    const names = plugins.map(pluginName);
    const buildProperties = names.indexOf('expo-build-properties');
    const singleWindow = names.indexOf('./plugins/with-single-window-scene');

    expect(buildProperties).toBeGreaterThanOrEqual(0);
    expect(singleWindow).toBeGreaterThan(buildProperties);
  });

  it('should be version 1.3.0', () => {
    expect(appConfig.expo.version).toBe('1.3.0');
  });
});

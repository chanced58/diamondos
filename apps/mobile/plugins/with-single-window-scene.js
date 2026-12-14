/**
 * Keeps the iOS app to one window under the UIKit scene life cycle.
 *
 * Why: apps built with the iOS 27 SDK must adopt scenes, which expo-build-properties'
 * `ios.enableSceneSupport` does by writing a UIApplicationSceneManifest that points at
 * Expo's EXExpoAppSceneDelegate. A second iPad window would start a second React
 * instance on the same WatermelonDB file, so the manifest must never allow multiple
 * scenes. Expo's manifest says false today; this pins it if a later patch changes it.
 *
 * Mods run in reverse order of the plugins that add them, so a plain withInfoPlist
 * listed after expo-build-properties would run before Expo writes the manifest (and
 * see none). This mod runs the rest of the chain first, then changes only
 * UIApplicationSupportsMultipleScenes, leaving the rest of Expo's manifest as written
 * (Expo's plugin refuses a manifest it doesn't recognize as its own).
 *
 * If a future Expo patch's own manifest set multiple scenes true, our forced false
 * would no longer equal Expo's SCENE_MANIFEST, and a non-clean prebuild over an
 * existing ios/ would throw Expo's "already declared by the app": run
 * `prebuild --clean` (EAS builds always start clean and are unaffected).
 *
 * Remove at SDK 58, whose template adopts scenes itself: check the template's
 * manifest keeps UIApplicationSupportsMultipleScenes false, or keep this plugin.
 */
/* eslint-disable @typescript-eslint/no-var-requires -- Expo loads config plugins as CommonJS */
const { withBaseMod } = require('expo/config-plugins');
/* eslint-enable @typescript-eslint/no-var-requires */

/** The Info.plist with its scene manifest, when it has one, limited to one window. */
function setSingleWindow(infoPlist) {
  const manifest = infoPlist.UIApplicationSceneManifest;
  if (!manifest) return infoPlist;
  return {
    ...infoPlist,
    UIApplicationSceneManifest: { ...manifest, UIApplicationSupportsMultipleScenes: false },
  };
}

function withSingleWindowScene(config) {
  return withBaseMod(config, {
    platform: 'ios',
    mod: 'infoPlist',
    async action({ modRequest: { nextMod, ...modRequest }, ...rest }) {
      const results = await nextMod({ ...rest, modRequest });
      results.modResults = setSingleWindow(results.modResults);
      return results;
    },
  });
}

module.exports = withSingleWindowScene;
module.exports.setSingleWindow = setSingleWindow;

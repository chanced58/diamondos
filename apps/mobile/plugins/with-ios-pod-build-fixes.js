/**
 * Raises every CocoaPods target's iOS deployment target to at least 16.4, the
 * app's own minimum (`app.json` expo-build-properties; Expo requires 16.4 from
 * SDK 55), in the Podfile's post_install after React Native's own.
 *
 * React Native 0.86 still declares 15.1 for its pods and the community pods it
 * pulls along (RNSVG, RNScreens, WatermelonDB, simdjson and others), and pods
 * declaring a lower target than the app have failed before on newer Xcode:
 * ExpoRouter's link previews on iOS 16 APIs, and Xcode 27 refusing pods that
 * target iOS 12. Keep this while any pod declares less than the app's minimum.
 * It is a guard, not a current requirement: a clean Xcode 27.2 build succeeds
 * without it; it protects against a newer Xcode refusing pods that declare older
 * targets.
 *
 * The earlier fmt C++17 override is gone: since the New Architecture (SDK 55)
 * React Native installs fmt 12.1 inside its prebuilt ReactNativeDependencies,
 * so there is no fmt pod to compile, and a clean Release build with Xcode 27.2
 * succeeds without it.
 */
/* eslint-disable @typescript-eslint/no-var-requires -- Expo loads config plugins as CommonJS */
const { withPodfile } = require('expo/config-plugins');
/* eslint-enable @typescript-eslint/no-var-requires */

const MARKER = '# @diamondos ios-pod-build-fixes';
const MIN_IOS = '16.4';

const FIXES = [
  `    ${MARKER}`,
  '    installer.pods_project.targets.each do |t|',
  '      t.build_configurations.each do |c|',
  `        c.build_settings['IPHONEOS_DEPLOYMENT_TARGET'] = '${MIN_IOS}' if c.build_settings['IPHONEOS_DEPLOYMENT_TARGET'].to_f < ${MIN_IOS}`,
  '      end',
  '    end',
].join('\n');

// React Native's post_install call, through its closing parenthesis.
const RN_POST_INSTALL = /react_native_post_install\([\s\S]*?\n\s*\)\n/;

function addPodBuildFixes(contents) {
  if (contents.includes(MARKER)) return contents;
  if (!RN_POST_INSTALL.test(contents)) {
    throw new Error('with-ios-pod-build-fixes: react_native_post_install(...) not found in the Podfile');
  }
  return contents.replace(RN_POST_INSTALL, (call) => `${call}${FIXES}\n`);
}

function withIosPodBuildFixes(config) {
  return withPodfile(config, (cfg) => {
    cfg.modResults.contents = addPodBuildFixes(cfg.modResults.contents);
    return cfg;
  });
}

module.exports = withIosPodBuildFixes;
module.exports.addPodBuildFixes = addPodBuildFixes;

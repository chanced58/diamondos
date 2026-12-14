/**
 * Two CocoaPods build settings the iOS app needs on Expo SDK 54 with the old
 * architecture, added to the Podfile's post_install after React Native's own.
 *
 * - fmt as C++17. With the old architecture Expo builds React Native from source
 *   (no prebuilt core), which compiles fmt 11.0.2. Apple clang in Xcode 26.4 and
 *   later rejects its consteval format-string checks ("call to consteval function
 *   ... is not a constant expression"); fmt only enables consteval for C++20, and
 *   its header overrides a -DFMT_USE_CONSTEVAL=0 flag, so the fmt pod alone is
 *   compiled as C++17. The upstream fix (fmt 12.1.0) ships with React Native 0.84+,
 *   which needs the New Architecture. Drop this when the app moves past SDK 54.
 * - Pod deployment targets of at least 16.4, the app's own minimum (`app.json`
 *   expo-build-properties; Expo itself requires 16.4 from SDK 55). Newer Xcode
 *   versions refuse pods that still declare older targets (RNSVG declares 12.4),
 *   and pods declaring 15.1 fail on iOS 16 APIs (ExpoRouter's link previews).
 */
/* eslint-disable @typescript-eslint/no-var-requires -- Expo loads config plugins as CommonJS */
const { withPodfile } = require('expo/config-plugins');
/* eslint-enable @typescript-eslint/no-var-requires */

const MARKER = '# @diamondos ios-pod-build-fixes';
const MIN_IOS = '16.4';

const FIXES = [
  `    ${MARKER}`,
  "    installer.pods_project.targets.select { |t| t.name == 'fmt' }.each do |t|",
  "      t.build_configurations.each { |c| c.build_settings['CLANG_CXX_LANGUAGE_STANDARD'] = 'c++17' }",
  '    end',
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

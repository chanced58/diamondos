/**
 * Turns on WatermelonDB's JSI (fast, synchronous) SQLite adapter on Android.
 *
 * WatermelonDB 0.28 ships its Android JSI bindings as a separate Gradle library
 * (`native/android-jsi`) with an ordinary React Native package,
 * `WatermelonDBJSIPackage`, whose `WMDatabaseJSIBridge` module the library's own
 * JS calls (`install()`) before choosing the adapter. React Native's autolinking
 * only links `native/android` (the bridge adapter), so without this plugin the
 * JSI library is never built and the app falls back to the slower asynchronous
 * adapter ("JSI SQLiteAdapter not available"). iOS installs JSI itself.
 *
 * Changes to the prebuilt `android/` project:
 * - settings.gradle includes WatermelonDB's `native/android-jsi` library, through
 *   the app's own `node_modules/@nozbe/watermelondb` link (its CMake build lists
 *   source files from react-native, @nozbe/sqlite and @nozbe/simdjson relative to
 *   that folder, so all three must be direct dependencies of apps/mobile under pnpm);
 * - the root build.gradle gives that library React Native's JSI header path and
 *   16 KB page alignment;
 * - app/build.gradle depends on it;
 * - MainApplication registers `com.nozbe.watermelondb.jsi.WatermelonDBJSIPackage`.
 */
/* eslint-disable @typescript-eslint/no-var-requires -- Expo loads config plugins as CommonJS */
const {
  withAppBuildGradle,
  withMainApplication,
  withProjectBuildGradle,
  withSettingsGradle,
} = require('expo/config-plugins');
/* eslint-enable @typescript-eslint/no-var-requires */

const MARKER = '// @diamondos watermelondb-android-jsi';
const JSI_PROJECT = ':watermelondb-jsi';
const JAVA_PACKAGE = 'com.nozbe.watermelondb.jsi';
// WatermelonDB 0.28's own package; its module is `WMDatabaseJSIBridge`.
const PACKAGE_CLASS = 'WatermelonDBJSIPackage';

const SETTINGS_BLOCK = [
  MARKER,
  `include '${JSI_PROJECT}'`,
  `project('${JSI_PROJECT}').projectDir = new File(rootProject.projectDir, '../node_modules/@nozbe/watermelondb/native/android-jsi')`,
].join('\n');

// The library's CMakeLists reaches React Native's JSI headers with `../` paths from
// its own folder. Under pnpm the compiler resolves `..` past the symlink into
// node_modules/.pnpm/@nozbe+watermelondb@x/node_modules, which holds @nozbe/sqlite and
// @nozbe/simdjson but not react-native, so the headers are added here instead.
const PROJECT_BUILD_BLOCK = [
  MARKER,
  'subprojects { subproject ->',
  `  if (subproject.path != '${JSI_PROJECT}') return`,
  "  subproject.plugins.withId('com.android.library') {",
  "    def reactNativeDir = new File(['node', '--print', \"require.resolve('react-native/package.json')\"].execute(null, rootDir).text.trim()).getParentFile()",
  // Quoted so a checkout path with spaces stays one compiler argument.
  '    subproject.android.defaultConfig.externalNativeBuild.cmake.cppFlags "-I\\"${reactNativeDir}/ReactCommon/jsi\\""',
  // Google Play requires 16 KB page-size support for apps targeting API 35 and
  // later. React Native's own libraries are built for it, but this is a separate
  // CMake project, which NDK r27 still links with 4 KB-aligned LOAD segments.
  '    subproject.android.defaultConfig.externalNativeBuild.cmake.arguments "-DANDROID_SUPPORT_FLEXIBLE_PAGE_SIZES=ON"',
  '  }',
  '}',
].join('\n');

const DEPENDENCY_LINE = `    implementation project('${JSI_PROJECT}') ${MARKER}`;
const PACKAGES_ANCHOR = 'PackageList(this).packages';
const JAVA_PACKAGES_ANCHOR = 'List<ReactPackage> packages = new PackageList(this).getPackages();';

function addJsiProjectToSettings(contents) {
  if (contents.includes(MARKER)) return contents;
  return `${contents.trimEnd()}\n\n${SETTINGS_BLOCK}\n`;
}

function addJsiHeadersToProjectBuild(contents) {
  if (contents.includes(MARKER)) return contents;
  return `${contents.trimEnd()}\n\n${PROJECT_BUILD_BLOCK}\n`;
}

function addJsiDependency(contents) {
  if (contents.includes(MARKER)) return contents;
  const anchor = /^dependencies \{\n/m;
  if (!anchor.test(contents)) {
    throw new Error(
      'with-watermelondb-android-jsi: no top-level `dependencies {` block in android/app/build.gradle',
    );
  }
  return contents.replace(anchor, (match) => `${match}${DEPENDENCY_LINE}\n`);
}

function addJsiPackage(contents, language) {
  if (contents.includes(PACKAGE_CLASS)) return contents;
  const packageClass = `${JAVA_PACKAGE}.${PACKAGE_CLASS}`;
  const isJava = language === 'java';
  // The Java template assigns the list to `packages`; the Kotlin one returns it.
  const anchor = isJava ? JAVA_PACKAGES_ANCHOR : PACKAGES_ANCHOR;
  if (!contents.includes(anchor)) {
    throw new Error(`with-watermelondb-android-jsi: \`${anchor}\` not found in MainApplication`);
  }
  const replacement = isJava
    ? `${anchor}\n      packages.add(new ${packageClass}());`
    : `${anchor}.apply { add(${packageClass}()) }`;
  return contents.replace(anchor, replacement);
}

function withWatermelonDbAndroidJsi(config) {
  config = withSettingsGradle(config, (cfg) => {
    cfg.modResults.contents = addJsiProjectToSettings(cfg.modResults.contents);
    return cfg;
  });
  config = withProjectBuildGradle(config, (cfg) => {
    cfg.modResults.contents = addJsiHeadersToProjectBuild(cfg.modResults.contents);
    return cfg;
  });
  config = withAppBuildGradle(config, (cfg) => {
    cfg.modResults.contents = addJsiDependency(cfg.modResults.contents);
    return cfg;
  });
  return withMainApplication(config, (cfg) => {
    cfg.modResults.contents = addJsiPackage(cfg.modResults.contents, cfg.modResults.language);
    return cfg;
  });
}

module.exports = withWatermelonDbAndroidJsi;
module.exports.addJsiProjectToSettings = addJsiProjectToSettings;
module.exports.addJsiHeadersToProjectBuild = addJsiHeadersToProjectBuild;
module.exports.addJsiDependency = addJsiDependency;
module.exports.addJsiPackage = addJsiPackage;

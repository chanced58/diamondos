/**
 * Turns on WatermelonDB's JSI (fast, synchronous) SQLite adapter on Android.
 *
 * WatermelonDB 0.27 installs its Android JSI bindings through
 * `ReactNativeHost.getJSIModulePackage()`, which React Native 0.74 removed, so
 * the library's documented setup no longer compiles and the app silently falls
 * back to the slower asynchronous bridge adapter. WatermelonDB 0.28 replaced it
 * with an ordinary native module (`WMDatabaseJSIBridge.install()`); this plugin
 * adds the same module to the generated Android project, and `src/db/android-jsi.ts`
 * calls it before the adapter is created. Drop this plugin when WatermelonDB is
 * upgraded to 0.28+, which ships the module itself.
 *
 * Changes to the prebuilt `android/` project:
 * - settings.gradle includes WatermelonDB's `native/android-jsi` library, through
 *   the app's own `node_modules/@nozbe/watermelondb` link (its CMake build lists
 *   source files from react-native, @nozbe/sqlite and @nozbe/simdjson relative to
 *   that folder, so all three must be direct dependencies of apps/mobile under pnpm);
 * - the root build.gradle gives that library React Native's JSI header path;
 * - app/build.gradle depends on it;
 * - the installer module is written into the library's Java package (it calls the
 *   package-private `JSIInstaller.install`) and registered in MainApplication.
 */
/* eslint-disable @typescript-eslint/no-var-requires -- Expo loads config plugins as CommonJS */
const fs = require('fs');
const path = require('path');
const {
  withAppBuildGradle,
  withDangerousMod,
  withMainApplication,
  withProjectBuildGradle,
  withSettingsGradle,
} = require('expo/config-plugins');
/* eslint-enable @typescript-eslint/no-var-requires */

const MARKER = '// @diamondos watermelondb-android-jsi';
const JSI_PROJECT = ':watermelondb-jsi';
const JAVA_PACKAGE = 'com.nozbe.watermelondb.jsi';
const PACKAGE_CLASS = 'WatermelonJSIInstallerPackage';
const MODULE_CLASS = 'WatermelonJSIInstallerModule';
// The name WatermelonDB 0.28 gives its own module, so 0.28's JS finds ours too.
const MODULE_NAME = 'WMDatabaseJSIBridge';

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
  // React Native 0.81 removed JSIModulePackage; WatermelonDB 0.27's own package class
  // implements it and no longer compiles. The app installs JSI through this plugin's
  // module instead, so that one file is left out of the library's Java build.
  "    subproject.tasks.withType(JavaCompile).configureEach { exclude '**/jsi/WatermelonDBJSIPackage.java' }",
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

const MODULE_SOURCE = `package ${JAVA_PACKAGE};

import android.util.Log;

import androidx.annotation.NonNull;

import com.facebook.react.bridge.JavaScriptContextHolder;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;

// Generated by plugins/with-watermelondb-android-jsi.js. Do not edit.
public class ${MODULE_CLASS} extends ReactContextBaseJavaModule {
  static final String NAME = "${MODULE_NAME}";

  ${MODULE_CLASS}(ReactApplicationContext reactContext) {
    super(reactContext);
  }

  @NonNull
  @Override
  public String getName() {
    return NAME;
  }

  // Runs on the JS thread, which the JSI runtime requires.
  @ReactMethod(isBlockingSynchronousMethod = true)
  public boolean install() {
    try {
      JavaScriptContextHolder jsContext = getReactApplicationContext().getJavaScriptContextHolder();
      if (jsContext == null) {
        Log.w(NAME, "No JavaScript runtime to install WatermelonDB JSI into");
        return false;
      }
      // Hold the holder's lock, as React Native's teardown does when it clears it, so
      // the runtime can't be cleared between the check and the install (which
      // dereferences it and would crash on 0).
      synchronized (jsContext) {
        long runtime = jsContext.get();
        if (runtime == 0) {
          Log.w(NAME, "No JavaScript runtime to install WatermelonDB JSI into");
          return false;
        }
        JSIInstaller.install(getReactApplicationContext(), runtime);
      }
      return true;
    } catch (Throwable error) {
      Log.e(NAME, "Failed to install WatermelonDB JSI", error);
      return false;
    }
  }
}
`;

const PACKAGE_SOURCE = `package ${JAVA_PACKAGE};

import androidx.annotation.NonNull;

import com.facebook.react.ReactPackage;
import com.facebook.react.bridge.NativeModule;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.uimanager.ViewManager;

import java.util.Collections;
import java.util.List;

// Generated by plugins/with-watermelondb-android-jsi.js. Do not edit.
public class ${PACKAGE_CLASS} implements ReactPackage {
  @NonNull
  @Override
  public List<NativeModule> createNativeModules(@NonNull ReactApplicationContext reactContext) {
    return Collections.<NativeModule>singletonList(new ${MODULE_CLASS}(reactContext));
  }

  @NonNull
  @Override
  public List<ViewManager> createViewManagers(@NonNull ReactApplicationContext reactContext) {
    return Collections.emptyList();
  }
}
`;

function writeInstallerSources(platformProjectRoot) {
  const dir = path.join(platformProjectRoot, 'app/src/main/java', ...JAVA_PACKAGE.split('.'));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${MODULE_CLASS}.java`), MODULE_SOURCE);
  fs.writeFileSync(path.join(dir, `${PACKAGE_CLASS}.java`), PACKAGE_SOURCE);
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
  config = withMainApplication(config, (cfg) => {
    cfg.modResults.contents = addJsiPackage(cfg.modResults.contents, cfg.modResults.language);
    return cfg;
  });
  return withDangerousMod(config, [
    'android',
    (cfg) => {
      writeInstallerSources(cfg.modRequest.platformProjectRoot);
      return cfg;
    },
  ]);
}

module.exports = withWatermelonDbAndroidJsi;
module.exports.addJsiProjectToSettings = addJsiProjectToSettings;
module.exports.addJsiHeadersToProjectBuild = addJsiHeadersToProjectBuild;
module.exports.addJsiDependency = addJsiDependency;
module.exports.addJsiPackage = addJsiPackage;
module.exports.writeInstallerSources = writeInstallerSources;
module.exports.MODULE_NAME = MODULE_NAME;

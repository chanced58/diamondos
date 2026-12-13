import fs from 'fs';
import os from 'os';
import path from 'path';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const plugin = require('../../plugins/with-watermelondb-android-jsi');

const SETTINGS = `rootProject.name = 'DiamondOS'

include ':app'
`;

const APP_BUILD_GRADLE = `android {
    namespace 'com.baseballcoachesapp'
}

dependencies {
    // The version of react-native is set by the React Native Gradle Plugin
    implementation("com.facebook.react:react-android")
}
`;

const KOTLIN_MAIN_APPLICATION = `class MainApplication : Application(), ReactApplication {
  override val reactNativeHost: ReactNativeHost = ReactNativeHostWrapper(
        this,
        object : DefaultReactNativeHost(this) {
          override fun getPackages(): List<ReactPackage> {
            return PackageList(this).packages
          }
      }
  )
}
`;

const JAVA_MAIN_APPLICATION = `  protected List<ReactPackage> getPackages() {
      List<ReactPackage> packages = new PackageList(this).getPackages();
      return packages;
  }
`;

describe('with-watermelondb-android-jsi', () => {
  it('should include the JSI library from the app node_modules link in settings.gradle', () => {
    const result = plugin.addJsiProjectToSettings(SETTINGS);

    expect(result).toContain("include ':watermelondb-jsi'");
    expect(result).toContain(
      "project(':watermelondb-jsi').projectDir = new File(rootProject.projectDir, '../node_modules/@nozbe/watermelondb/native/android-jsi')",
    );
    expect(result.startsWith(SETTINGS.trimEnd())).toBe(true);
  });

  it("should give only the JSI library React Native's JSI headers in the root build.gradle", () => {
    const rootBuild = 'apply plugin: "com.facebook.react.rootproject"\n';
    const result = plugin.addJsiHeadersToProjectBuild(rootBuild);

    expect(result.startsWith(rootBuild.trimEnd())).toBe(true);
    expect(result).toContain("if (subproject.path != ':watermelondb-jsi') return");
    expect(result).toContain("subproject.plugins.withId('com.android.library')");
    // Quoted so a checkout path with spaces stays one compiler argument.
    expect(result).toContain('cmake.cppFlags "-I\\"${reactNativeDir}/ReactCommon/jsi\\""');
    expect(plugin.addJsiHeadersToProjectBuild(result)).toBe(result);
  });

  it("should leave WatermelonDB's own JSIModulePackage class out of the JSI library build", () => {
    // React Native 0.81 removed JSIModulePackage, so WatermelonDB 0.27's
    // WatermelonDBJSIPackage.java no longer compiles; the app uses this plugin's
    // installer module instead, so the file is excluded from compilation.
    const result = plugin.addJsiHeadersToProjectBuild('apply plugin: "com.facebook.react.rootproject"\n');

    expect(result).toContain(
      "subproject.tasks.withType(JavaCompile).configureEach { exclude '**/jsi/WatermelonDBJSIPackage.java' }",
    );
  });

  it('should build the JSI library with 16 KB page alignment, as Google Play requires from API 35', () => {
    // The library is a separate CMake project, so React Native's own 16 KB
    // setting doesn't reach it: with NDK r27 its LOAD segments were 4 KB aligned.
    const result = plugin.addJsiHeadersToProjectBuild('apply plugin: "com.facebook.react.rootproject"\n');

    expect(result).toContain(
      'subproject.android.defaultConfig.externalNativeBuild.cmake.arguments "-DANDROID_SUPPORT_FLEXIBLE_PAGE_SIZES=ON"',
    );
  });

  it('should add the JSI library as the first app dependency', () => {
    const result = plugin.addJsiDependency(APP_BUILD_GRADLE);

    expect(result).toContain(
      "dependencies {\n    implementation project(':watermelondb-jsi')",
    );
    expect(result).toContain('implementation("com.facebook.react:react-android")');
  });

  it('should refuse an app build.gradle with no top-level dependencies block', () => {
    expect(() => plugin.addJsiDependency('android {\n}\n')).toThrow(/dependencies/);
  });

  it('should register the installer package in a Kotlin MainApplication', () => {
    const result = plugin.addJsiPackage(KOTLIN_MAIN_APPLICATION, 'kt');

    expect(result).toContain(
      'return PackageList(this).packages.apply { add(com.nozbe.watermelondb.jsi.WatermelonJSIInstallerPackage()) }',
    );
  });

  it('should register the installer package in a Java MainApplication', () => {
    const result = plugin.addJsiPackage(JAVA_MAIN_APPLICATION, 'java');

    expect(result).toContain(
      'List<ReactPackage> packages = new PackageList(this).getPackages();\n      packages.add(new com.nozbe.watermelondb.jsi.WatermelonJSIInstallerPackage());',
    );
    expect(plugin.addJsiPackage(result, 'java')).toBe(result);
  });

  it('should refuse a MainApplication it cannot find the package list in', () => {
    expect(() => plugin.addJsiPackage('class MainApplication {}', 'kt')).toThrow(/PackageList/);
  });

  it('should leave already-patched files unchanged when prebuild runs again', () => {
    const settings = plugin.addJsiProjectToSettings(SETTINGS);
    const gradle = plugin.addJsiDependency(APP_BUILD_GRADLE);
    const mainApplication = plugin.addJsiPackage(KOTLIN_MAIN_APPLICATION, 'kt');

    expect(plugin.addJsiProjectToSettings(settings)).toBe(settings);
    expect(plugin.addJsiDependency(gradle)).toBe(gradle);
    expect(plugin.addJsiPackage(mainApplication, 'kt')).toBe(mainApplication);
  });

  it('should write the installer module into the WatermelonDB JSI package under the name its JS looks for', () => {
    const androidRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wmelon-jsi-'));
    try {
      plugin.writeInstallerSources(androidRoot);

      const dir = path.join(androidRoot, 'app/src/main/java/com/nozbe/watermelondb/jsi');
      const moduleSource = fs.readFileSync(path.join(dir, 'WatermelonJSIInstallerModule.java'), 'utf8');
      const packageSource = fs.readFileSync(path.join(dir, 'WatermelonJSIInstallerPackage.java'), 'utf8');

      expect(moduleSource).toContain('package com.nozbe.watermelondb.jsi;');
      expect(moduleSource).toContain(`"${plugin.MODULE_NAME}"`);
      expect(plugin.MODULE_NAME).toBe('WMDatabaseJSIBridge');
      // The runtime is read, checked and used under the lock React Native clears it with.
      expect(moduleSource).toMatch(
        /synchronized \(jsContext\) \{\s+long runtime = jsContext\.get\(\);\s+if \(runtime == 0\) \{[\s\S]+?JSIInstaller\.install\(getReactApplicationContext\(\), runtime\);\s+\}/,
      );
      expect(packageSource).toContain('new WatermelonJSIInstallerModule(reactContext)');
    } finally {
      fs.rmSync(androidRoot, { recursive: true, force: true });
    }
  });
});

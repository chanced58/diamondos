// A module, so `plugin` doesn't collide with other test files' globals.
export {};

// eslint-disable-next-line @typescript-eslint/no-var-requires
const plugin = require('../../plugins/with-watermelondb-android-jsi');

const SETTINGS = `rootProject.name = 'InningLink'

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

// The Expo SDK 55 template's shape (New Architecture, ReactHost).
const KOTLIN_MAIN_APPLICATION = `class MainApplication : Application(), ReactApplication {
  override val reactHost: ReactHost by lazy {
    getDefaultReactHost(
      context = applicationContext,
      packageList =
        PackageList(this).packages.apply {
          // add(MyReactNativePackage())
        }
    )
  }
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

  it("should compile WatermelonDB 0.28's own JSI package rather than leaving it out", () => {
    // 0.27's WatermelonDBJSIPackage implemented JSIModulePackage, which React Native
    // removed, so the plugin excluded it; 0.28's is an ordinary ReactPackage.
    const result = plugin.addJsiHeadersToProjectBuild('apply plugin: "com.facebook.react.rootproject"\n');

    expect(result).not.toContain('WatermelonDBJSIPackage.java');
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

  it("should register WatermelonDB's JSI package in a Kotlin MainApplication", () => {
    const result = plugin.addJsiPackage(KOTLIN_MAIN_APPLICATION, 'kt');

    expect(result).toContain(
      'PackageList(this).packages.apply { add(com.nozbe.watermelondb.jsi.WatermelonDBJSIPackage()) }.apply {',
    );
  });

  it("should register WatermelonDB's JSI package in a Java MainApplication", () => {
    const result = plugin.addJsiPackage(JAVA_MAIN_APPLICATION, 'java');

    expect(result).toContain(
      'List<ReactPackage> packages = new PackageList(this).getPackages();\n      packages.add(new com.nozbe.watermelondb.jsi.WatermelonDBJSIPackage());',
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
});

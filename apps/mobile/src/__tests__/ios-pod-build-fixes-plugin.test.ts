// eslint-disable-next-line @typescript-eslint/no-var-requires
const plugin = require('../../plugins/with-ios-pod-build-fixes');

// The post_install block `expo prebuild` generates for SDK 54 (old architecture).
const PODFILE = `target 'DiamondOS' do
  use_expo_modules!

  post_install do |installer|
    react_native_post_install(
      installer,
      config[:reactNativePath],
      :mac_catalyst_enabled => false,
      :ccache_enabled => ccache_enabled?(podfile_properties),
    )
  end
end
`;

describe('with-ios-pod-build-fixes', () => {
  it('should compile the fmt pod as C++17 after React Native\'s post_install', () => {
    const result = plugin.addPodBuildFixes(PODFILE);

    expect(result).toContain(
      "installer.pods_project.targets.select { |t| t.name == 'fmt' }.each do |t|",
    );
    expect(result).toContain("c.build_settings['CLANG_CXX_LANGUAGE_STANDARD'] = 'c++17'");
    expect(result.indexOf('react_native_post_install(')).toBeLessThan(result.indexOf("t.name == 'fmt'"));
    expect(result.indexOf("t.name == 'fmt'")).toBeLessThan(result.lastIndexOf('  end\nend'));
  });

  it('should raise every pod deployment target below the app minimum to 15.1', () => {
    const result = plugin.addPodBuildFixes(PODFILE);

    expect(result).toContain(
      "c.build_settings['IPHONEOS_DEPLOYMENT_TARGET'] = '15.1' if c.build_settings['IPHONEOS_DEPLOYMENT_TARGET'].to_f < 15.1",
    );
  });

  it('should leave an already-patched Podfile unchanged when prebuild runs again', () => {
    const once = plugin.addPodBuildFixes(PODFILE);

    expect(plugin.addPodBuildFixes(once)).toBe(once);
  });

  it('should refuse a Podfile without React Native\'s post_install call', () => {
    expect(() => plugin.addPodBuildFixes("post_install do |installer|\nend\n")).toThrow(/react_native_post_install/);
  });
});

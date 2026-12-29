// eslint-disable-next-line @typescript-eslint/no-var-requires
const plugin = require('../../plugins/with-ios-pod-build-fixes');

// The post_install block `expo prebuild` generates for SDK 57.
const PODFILE = `target 'InningLink' do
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
  it('should leave fmt to React Native, whose prebuilt dependencies ship fmt 12.1 (no C++17 override)', () => {
    const result = plugin.addPodBuildFixes(PODFILE);

    expect(result).not.toContain("t.name == 'fmt'");
    expect(result).not.toContain('CLANG_CXX_LANGUAGE_STANDARD');
  });

  it('should add the deployment-target floor after React Native\'s post_install, inside the block', () => {
    const result = plugin.addPodBuildFixes(PODFILE);
    const floor = result.indexOf("IPHONEOS_DEPLOYMENT_TARGET'] = '16.4'");

    expect(result.indexOf('react_native_post_install(')).toBeLessThan(floor);
    expect(floor).toBeLessThan(result.lastIndexOf('  end\nend'));
  });

  it('should raise every pod deployment target below the app minimum to 16.4', () => {
    const result = plugin.addPodBuildFixes(PODFILE);

    expect(result).toContain(
      "c.build_settings['IPHONEOS_DEPLOYMENT_TARGET'] = '16.4' if c.build_settings['IPHONEOS_DEPLOYMENT_TARGET'].to_f < 16.4",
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

import { readFileSync, realpathSync } from 'fs';
import { dirname, join } from 'path';

/**
 * pnpm satisfies a peer dependency with any version already in the graph, so
 * after an SDK upgrade expo got the previous SDK's @expo/dom-webview (a native
 * module) and jest-expo the previous React Native's @react-native/jest-preset.
 * apps/mobile lists both directly to pin the versions the new SDK needs.
 */
const mobileRoot = join(__dirname, '..', '..');

function packageDir(pkg: string, fromDir: string): string {
  return dirname(realpathSync(require.resolve(`${pkg}/package.json`, { paths: [fromDir] })));
}

function versionOf(dir: string): string {
  return (JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { version: string })
    .version;
}

function majorMinor(version: string): string {
  return version.split('.').slice(0, 2).join('.');
}

it('should give expo the @expo/dom-webview of its own SDK', () => {
  const expoDir = packageDir('expo', mobileRoot);
  const domWebview = versionOf(packageDir('@expo/dom-webview', expoDir));

  expect(domWebview.split('.')[0]).toBe(versionOf(expoDir).split('.')[0]);
});

it("should give jest-expo the @react-native/jest-preset of the app's React Native", () => {
  const jestExpoDir = packageDir('jest-expo', mobileRoot);
  const jestPreset = versionOf(packageDir('@react-native/jest-preset', jestExpoDir));

  expect(majorMinor(jestPreset)).toBe(
    majorMinor(versionOf(packageDir('react-native', mobileRoot))),
  );
});

it('should resolve one react-native for the app and @baseball/ui', () => {
  // pnpm names a package's directory after the peers it resolved, so two
  // workspace packages can get two copies of react-native (and, through it, two
  // NativeWind runtimes) when their peer sets differ.
  const uiRoot = join(mobileRoot, '..', '..', 'packages', 'ui');

  expect(packageDir('react-native', uiRoot)).toBe(packageDir('react-native', mobileRoot));
});

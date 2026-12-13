import { readFileSync, realpathSync } from 'fs';
import { dirname, join } from 'path';

/**
 * expo-router 6 needs @expo/metro-runtime ^6.1.2 (HMR, the error overlay, the
 * location polyfill), but pnpm once satisfied it with the SDK 53 runtime
 * (5.0.5) already in the graph. apps/mobile lists it directly to pin SDK 54's.
 */
const mobileRoot = join(__dirname, '..', '..');

function versionFrom(fromDir: string, pkg: string): string {
  const path = require.resolve(`${pkg}/package.json`, { paths: [fromDir] });
  return (JSON.parse(readFileSync(path, 'utf8')) as { version: string }).version;
}

function major(version: string): number {
  return Number(version.replace(/^[^\d]*/, '').split('.')[0]);
}

it("should give expo-router the @expo/metro-runtime major version it declares", () => {
  const routerDir = dirname(realpathSync(require.resolve('expo-router/package.json', { paths: [mobileRoot] })));
  const routerPkg = JSON.parse(readFileSync(join(routerDir, 'package.json'), 'utf8')) as {
    dependencies?: Record<string, string>;
    peerDependencies?: Record<string, string>;
  };
  const declared = routerPkg.dependencies?.['@expo/metro-runtime'] ?? routerPkg.peerDependencies?.['@expo/metro-runtime'];
  expect(declared).toBeDefined();
  expect(major(versionFrom(routerDir, '@expo/metro-runtime'))).toBe(major(declared as string));
});

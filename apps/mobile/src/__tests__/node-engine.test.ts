import { readFileSync, realpathSync } from 'fs';
import { join } from 'path';

/**
 * React Native 0.81 (and SDK 54's Metro) require Node 20.19.4 or later. The
 * workspace's own `engines.node` floor states it up front, so a developer on an
 * older Node 20 is told when installing instead of failing in the toolchain.
 */
const mobileRoot = join(__dirname, '..', '..');

function floorOf(range: string): number[] {
  const match = /^>=\s*(\d+)\.(\d+)\.(\d+)$/.exec(range.trim());
  if (!match) throw new Error(`expected a ">=x.y.z" range, got "${range}"`);
  return match.slice(1).map(Number);
}

function isAtLeast(version: number[], floor: number[]): boolean {
  for (let i = 0; i < 3; i += 1) {
    if (version[i] !== floor[i]) return version[i] > floor[i];
  }
  return true;
}

it("should not let the workspace's Node floor fall below React Native's", () => {
  const workspace = JSON.parse(readFileSync(join(mobileRoot, '..', '..', 'package.json'), 'utf8')) as {
    engines: { node: string };
  };
  const reactNativePkg = realpathSync(require.resolve('react-native/package.json', { paths: [mobileRoot] }));
  const reactNative = JSON.parse(readFileSync(reactNativePkg, 'utf8')) as { engines: { node: string } };

  expect(isAtLeast(floorOf(workspace.engines.node), floorOf(reactNative.engines.node))).toBe(true);
});

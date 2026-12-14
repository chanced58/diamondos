import { readFileSync, realpathSync } from 'fs';
import { join } from 'path';

/**
 * React Native requires Node 20.19.4 or later (0.85 states it as a union,
 * `^20.19.4 || ^22.13.0 || ^24.3.0 || >= 25.0.0`, whose lowest bound is the
 * floor). The workspace's own `engines.node` floor states it up front, so a
 * developer on an older Node 20 is told when installing instead of failing in
 * the toolchain.
 */
const mobileRoot = join(__dirname, '..', '..');

/** The lowest version a `>=x.y.z` / `^x.y.z` range, or a `||` union of them, allows. */
function floorOf(range: string): number[] {
  const bounds = range.split('||').map((part) => {
    const match = /^(?:>=|\^)\s*(\d+)\.(\d+)\.(\d+)$/.exec(part.trim());
    if (!match) throw new Error(`expected ">=x.y.z" or "^x.y.z" bounds, got "${range}"`);
    return match.slice(1).map(Number);
  });
  return bounds.reduce((lowest, bound) => (isAtLeast(bound, lowest) ? lowest : bound));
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

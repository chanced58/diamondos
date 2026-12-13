import { readFileSync, realpathSync } from 'fs';
import { join } from 'path';

/**
 * The mobile app (Expo SDK 54) uses React 19 types; web stays on React 18.
 * Next 14's own .d.ts files import `react` and reference `react/experimental`
 * from inside pnpm's store. Without a link of their own they resolve through
 * the hoisted `node_modules/.pnpm/node_modules/@types/react` — whichever
 * version pnpm hoisted — and when that was 19, `pnpm type-check` and
 * `next build` failed on every intrinsic element's props. The root
 * package.json gives `next` (and the other packages below) optional peers on
 * the React types (pnpm packageExtensions), so pnpm links web's own types
 * into their folders.
 */
const webRoot = join(__dirname, '..', '..');

function readJson(path: string): Record<string, unknown> {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function majorOf(range: string): number {
  return Number(range.replace(/^[^\d]*/, '').split('.')[0]);
}

// A package's own folder in pnpm's store. Resolved through its entry point,
// since some (resend) don't export their package.json.
function packageDir(pkg: string): string {
  const entry = realpathSync(require.resolve(pkg, { paths: [webRoot] }));
  const marker = `/node_modules/${pkg}/`;
  return entry.slice(0, entry.lastIndexOf(marker) + marker.length - 1);
}

function typesMajorSeenFrom(fromDir: string, typesPackage: string): number {
  const pkgPath = require.resolve(`${typesPackage}/package.json`, { paths: [fromDir] });
  return majorOf((readJson(pkgPath) as { version: string }).version);
}

// Packages in web's type program that read React types without a peer link of
// their own (found with `tsc --explainFiles`). Each gets optional peers on
// @types/react and @types/react-dom in the root package.json's
// pnpm.packageExtensions, so pnpm links web's own types next to it.
const PACKAGES_READING_REACT_TYPES = [
  'next',
  '@dnd-kit/core',
  '@dnd-kit/sortable',
  '@dnd-kit/utilities',
  '@react-google-maps/api',
  'resend',
];

describe("web dependencies' React types", () => {
  const reactMajor = majorOf(
    (readJson(join(webRoot, 'package.json')) as { dependencies: Record<string, string> }).dependencies.react,
  );

  it.each(PACKAGES_READING_REACT_TYPES)(
    "should resolve @types/react from %s's own folder at web's React major version",
    (pkg) => {
      expect(typesMajorSeenFrom(packageDir(pkg), '@types/react')).toBe(reactMajor);
    },
  );

  it("should resolve @types/react-dom from next's own folder at web's React major version", () => {
    expect(typesMajorSeenFrom(packageDir('next'), '@types/react-dom')).toBe(reactMajor);
  });
});

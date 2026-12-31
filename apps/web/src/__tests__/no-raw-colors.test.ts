/**
 * Guard: no page or shared component may hardcode colors.
 *
 * Hex literals and Tailwind hues outside the themed palette (slate, sky, teal,
 * ...) do not follow the Light/Dark/Dugout theme, so they render wrong in Dark.
 * Use `var(--app-*)`, `rgb(var(--dos-<role>-<color>-<shade>))`, or the themed
 * Tailwind classes instead.
 */
import fs from 'fs';
import path from 'path';

const SRC = path.resolve(__dirname, '..');

/**
 * Directories (relative to `src`) that are scanned: the shared components and
 * every page, public pages included (minus EXCLUDED_DIRS).
 */
const SCAN_ROOTS = ['components', 'app'];

/** Directory prefixes (relative to `src`) that are never scanned. */
const EXCLUDED_DIRS = [
  'app/api/', // route handlers, no UI
];

/** File names never scanned: generated Open Graph images, not themed pages. */
const EXCLUDED_FILE_NAMES = ['opengraph-image.tsx'];

/**
 * Files allowed to contain raw colors (path relative to `src`, forward
 * slashes). Every entry needs a concrete reason.
 */
export const RAW_COLOR_ALLOWLIST: Record<string, string> = {
  'app/(app)/teams/[teamId]/admin/TeamBrandingForm.tsx':
    'Default values for the team color picker (<input type="color"> needs a hex); they are the team\'s own chosen colors, not UI styling.',
};

/**
 * Files whose field drawings use fixed colors (grass, dirt, ball marks) in every
 * theme. Hex is allowed in them; unthemed Tailwind hues are still flagged,
 * because the public scorekeeper demo follows the visitor's theme.
 */
const FIELD_DRAWING_FILES = [
  'app/(app)/games/[gameId]/score/DefensiveDiamond.tsx',
  'app/(app)/games/[gameId]/score/HitLocationPicker.tsx',
  'app/(app)/games/[gameId]/score/ScoringBoard.tsx',
];

// 3-, 4-, 6- and 8-digit hex (4 and 8 carry an alpha channel).
const HEX_BODY = '#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\\b';
const HEX_RE = new RegExp(HEX_BODY);
const HEX_IN_STRING_RE = new RegExp(`['"\`][^'"\`]*${HEX_BODY}`);
const UNTHEMED_HUE_RE =
  /\b(?:bg|text|border|ring|fill|stroke|from|to|via|divide|placeholder)-(?:slate|zinc|neutral|stone|lime|teal|cyan|sky|indigo|violet|fuchsia|pink|rose)-\d/;

// A fixed white page background (e.g. a translucent sticky header) stays white
// in Dark and Dugout, under theme-colored text. Use rgb(var(--dos-app-surface) / a).
// Faint white overlays (alpha below .5) on always-dark surfaces are fine.
const FIXED_WHITE_BACKGROUND_RE =
  /background(?:Color)?:\s*['"`]rgba?\(\s*255[\s,]+255[\s,]+255\s*(?:[,/]\s*(?:0?\.[5-9]\d*|1(?:\.0*)?)\s*)?\)/;

// The fixed --brand/--turf/--clay ramps don't follow the theme: a pale one (50–200)
// as a fill turns into a light slab under light text in Dark and Dugout. Use the
// themed rgb(var(--dos-bg-<hue>-<shade>)) instead.
const FIXED_PALE_FILL_RE = /background(?:Color)?:[^;]*?var\(--(?:brand|turf|clay)-(?:50|100|200)\)/;

function toPosix(p: string): string {
  return p.split(path.sep).join('/');
}

function walk(dir: string, out: string[]): void {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') continue;
      walk(full, out);
    } else if (/\.tsx?$/.test(entry.name) && !/\.d\.ts$/.test(entry.name)) {
      out.push(full);
    }
  }
}

/** Does this line hold a hex literal inside a string or template literal? */
export function hasHexInString(line: string): boolean {
  const match = HEX_RE.exec(line);
  if (!match) return false;
  // Ignore line comments and anything that is not quoted on the line.
  const code = line.replace(/\/\/.*$/, '');
  if (!HEX_RE.test(code)) return false;
  return HEX_IN_STRING_RE.test(code);
}

function findOffenders(): string[] {
  const files: string[] = [];
  for (const root of SCAN_ROOTS) walk(path.join(SRC, root), files);

  const offenders: string[] = [];
  for (const file of files) {
    const rel = toPosix(path.relative(SRC, file));
    if (EXCLUDED_DIRS.some((dir) => rel.startsWith(dir))) continue;
    if (EXCLUDED_FILE_NAMES.includes(path.basename(rel))) continue;
    if (rel in RAW_COLOR_ALLOWLIST) continue;

    const lines = fs.readFileSync(file, 'utf8').split('\n');
    const allowsHex = FIELD_DRAWING_FILES.includes(rel);
    lines.forEach((line, i) => {
      if ((!allowsHex && hasHexInString(line)) || UNTHEMED_HUE_RE.test(line) || FIXED_WHITE_BACKGROUND_RE.test(line) || FIXED_PALE_FILL_RE.test(line)) {
        offenders.push(`src/${rel}:${i + 1}  ${line.trim().slice(0, 100)}`);
      }
    });
  }
  return offenders;
}

describe('hex detection', () => {
  it('flags 3-, 4-, 6- and 8-digit hex inside a string', () => {
    expect(hasHexInString(`const a = '#fff';`)).toBe(true);
    expect(hasHexInString(`const a = '#fff8';`)).toBe(true);
    expect(hasHexInString(`const a = "#1a2b3c";`)).toBe(true);
    expect(hasHexInString('const a = `#1a2b3c4d`;')).toBe(true);
  });

  it('does not flag anchors, comments or unquoted text', () => {
    expect(hasHexInString(`<a href="#section">Jump</a>`)).toBe(false);
    expect(hasHexInString(`<a href="#features">Jump</a>`)).toBe(false);
    expect(hasHexInString(`const a = 1; // #fff`)).toBe(false);
  });
});

describe('fixed white background detection', () => {
  it('flags a fixed white background in a style object', () => {
    expect(FIXED_WHITE_BACKGROUND_RE.test(`background: 'rgba(255,255,255,.85)',`)).toBe(true);
    expect(FIXED_WHITE_BACKGROUND_RE.test(`backgroundColor: "rgb(255 255 255)"`)).toBe(true);
  });

  it('does not flag white text or a themed surface', () => {
    expect(FIXED_WHITE_BACKGROUND_RE.test(`color: 'rgba(255,255,255,.7)',`)).toBe(false);
    expect(FIXED_WHITE_BACKGROUND_RE.test(`background: 'rgb(var(--dos-app-surface) / .85)',`)).toBe(false);
  });

  it('does not flag a faint white overlay on a dark surface', () => {
    expect(FIXED_WHITE_BACKGROUND_RE.test(`background: 'rgba(255,255,255,.08)',`)).toBe(false);
    expect(FIXED_WHITE_BACKGROUND_RE.test(`background: 'rgba(255,255,255,0.05)',`)).toBe(false);
  });
});

describe('fixed pale fill detection', () => {
  it('flags a pale fixed-ramp fill', () => {
    expect(FIXED_PALE_FILL_RE.test(`background: r.ours ? 'rgba(34,197,94,0.16)' : 'var(--brand-100)',`)).toBe(true);
    expect(FIXED_PALE_FILL_RE.test(`backgroundColor: 'var(--turf-50)'`)).toBe(true);
  });

  it('does not flag a themed fill, a dark shade or a border', () => {
    expect(FIXED_PALE_FILL_RE.test(`background: 'rgb(var(--dos-bg-brand-100))',`)).toBe(false);
    expect(FIXED_PALE_FILL_RE.test(`background: 'var(--brand-900)',`)).toBe(false);
    expect(FIXED_PALE_FILL_RE.test(`borderLeft: '3px solid var(--turf-200)',`)).toBe(false);
  });
});

describe('no raw colors in themed UI', () => {
  it('has a reason for every allowlist entry', () => {
    for (const [file, reason] of Object.entries(RAW_COLOR_ALLOWLIST)) {
      expect(reason.trim().length).toBeGreaterThan(10);
      expect(fs.existsSync(path.join(SRC, file))).toBe(true);
    }
  });

  it('uses no hex literals or unthemed Tailwind hues', () => {
    const offenders = findOffenders();
    if (offenders.length > 0) {
      throw new Error(
        `${offenders.length} raw color(s) found. Use var(--app-*), ` +
          `rgb(var(--dos-<role>-<color>-<shade>)) or themed Tailwind classes, ` +
          `or add the file to RAW_COLOR_ALLOWLIST with a reason:\n` +
          offenders.join('\n'),
      );
    }
  });
});

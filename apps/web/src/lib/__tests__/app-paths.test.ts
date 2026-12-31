import { readdirSync, statSync } from 'fs';
import { join } from 'path';
import { isAppPath, APP_PATH_PREFIXES } from '../app-paths';

const APP_DIR = join(__dirname, '../../app');

function subfolders(dir: string): string[] {
  return readdirSync(dir).filter(
    (name) =>
      !name.startsWith('_') &&
      !name.startsWith('(') &&
      statSync(join(dir, name)).isDirectory(),
  );
}

describe('isAppPath', () => {
  it.each(['/dashboard', '/games/123', '/games/123/score', '/live/abc', '/players/me'])(
    '%s is an app path',
    (path) => {
      expect(isAppPath(path)).toBe(true);
    },
  );

  it.each([
    '/',
    '/l/x',
    '/leagues',
    '/login',
    '/players/signup',
    '/p/abc',
    '/about',
    '/demo',
    '/demo/scorekeeper',
    '/offline',
    '/auth/callback',
  ])('%s is not an app path', (path) => {
    expect(isAppPath(path)).toBe(false);
  });

  it('matches on a segment boundary', () => {
    expect(isAppPath('/league')).toBe(true);
    expect(isAppPath('/league/x')).toBe(true);
    expect(isAppPath('/leagues')).toBe(false);
    expect(isAppPath('/players')).toBe(false);
    expect(isAppPath('/players/mean')).toBe(false);
  });

  it('never lists bare /players', () => {
    expect(APP_PATH_PREFIXES).not.toContain('/players');
  });

  describe('disk walk', () => {
    it('lists every top-level (app) folder', () => {
      const missing: string[] = [];
      for (const seg of subfolders(join(APP_DIR, '(app)'))) {
        const paths =
          seg === 'players'
            ? subfolders(join(APP_DIR, '(app)', 'players')).map((s) => `/players/${s}`)
            : [`/${seg}`];
        for (const p of paths) if (!isAppPath(p)) missing.push(p);
      }
      expect(missing).toEqual([]);
    });

    it('finds the (app) folders it is meant to cover', () => {
      expect(subfolders(join(APP_DIR, '(app)'))).toEqual(expect.arrayContaining(['dashboard', 'players']));
    });

    it('makes no (auth) folder an app path, including nested ones', () => {
      const appPaths: string[] = [];
      const authDir = join(APP_DIR, '(auth)');
      for (const seg of subfolders(authDir)) {
        const paths = [`/${seg}`, ...subfolders(join(authDir, seg)).map((s) => `/${seg}/${s}`)];
        for (const p of paths) if (isAppPath(p)) appPaths.push(p);
      }
      expect(appPaths).toEqual([]);
    });

    it('makes no top-level non-group folder of src/app an app path', () => {
      // Review Focus 2: a new public route must not be put behind sign-in silently. Route
      // groups ((app), (auth)), private folders (_x) and `api` are skipped; a
      // top-level folder that belongs to the signed-in app lives in (app).
      const appPaths = subfolders(APP_DIR)
        .filter((seg) => seg !== 'api')
        .filter((seg) => isAppPath(`/${seg}`) || isAppPath(`/${seg}/x`));
      expect(appPaths).toEqual([]);
    });

    it('finds the public folders it is meant to cover', () => {
      const segs = subfolders(APP_DIR);
      expect(segs).toEqual(expect.arrayContaining(['auth', 'demo', 'l']));
      expect(segs).not.toContain('(app)');
    });

    it.each(['/l', '/p', '/leagues', '/about', '/demo', '/offline', '/auth'])(
      'public route %s is not an app path',
      (p) => {
        expect(isAppPath(p)).toBe(false);
        expect(isAppPath(`${p}/x`)).toBe(false);
      },
    );
  });
});

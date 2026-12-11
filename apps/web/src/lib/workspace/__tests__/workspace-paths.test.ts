import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative, sep } from 'path';
import {
  ADMIN_ONLY_LEAGUE_PATHS,
  WORKSPACE_PATH_KINDS,
  contextKindForPath,
  isAdminOnlyLeaguePath,
  organizationSlugForPath,
} from '../workspace-paths';

const APP_GROUP_DIR = join(__dirname, '../../../app/(app)');

function pageFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return pageFiles(full);
    return name === 'page.tsx' ? [full] : [];
  });
}

describe('contextKindForPath', () => {
  it.each([
    ['/organization/boise-mens-baseball', 'organization'],
    ['/organization/boise-mens-baseball/home', 'organization'],
    ['/league/admin', 'league'],
    ['/league/admin/games/abc', 'league'],
    ['/league/setup', 'league'],
    ['/league', 'team'],
    ['/league/', 'team'],
    ['/dashboard', 'team'],
    ['/games/1/score', 'team'],
    ['/teams/t1/roster', 'team'],
    ['/messages', 'team'],
    ['/practices', 'team'],
    ['/compliance', 'team'],
    ['/tournaments', 'team'],
    ['/live/x', 'team'],
    ['/schedule', 'team'],
    ['/bullpen', 'team'],
    ['/analytics', 'team'],
    ['/settings/appearance', null],
    ['/training', null],
    ['/players/me', null],
    ['/players/profile/u1', null],
    ['/leagues', null],
  ])('should map %s to %s for a non-platform admin', (path, kind) => {
    expect(contextKindForPath(path, { isPlatformAdmin: false })).toBe(kind);
  });

  it('should map /admin and /admin/create-team to team for a non-platform admin', () => {
    expect(contextKindForPath('/admin', { isPlatformAdmin: false })).toBe('team');
    expect(contextKindForPath('/admin/create-team', { isPlatformAdmin: false })).toBe('team');
  });

  it('should map /admin to null for a platform admin', () => {
    expect(contextKindForPath('/admin', { isPlatformAdmin: true })).toBeNull();
    expect(contextKindForPath('/admin/organizations', { isPlatformAdmin: true })).toBeNull();
  });
});

describe('organizationSlugForPath', () => {
  it('should read the organization slug from the path', () => {
    expect(organizationSlugForPath('/organization/boise-mens-baseball/home')).toBe('boise-mens-baseball');
    expect(organizationSlugForPath('/organization/a%20b')).toBe('a b');
    expect(organizationSlugForPath('/league/admin')).toBeNull();
  });
});

describe('isAdminOnlyLeaguePath', () => {
  it('should treat announcements, awards, import and registration as admin-only league pages', () => {
    expect([...ADMIN_ONLY_LEAGUE_PATHS]).toEqual([
      '/league/admin/announcements',
      '/league/admin/awards',
      '/league/admin/import',
      '/league/admin/registration',
    ]);
    expect(isAdminOnlyLeaguePath('/league/admin/registration')).toBe(true);
    expect(isAdminOnlyLeaguePath('/league/admin/registration/export')).toBe(true);
    expect(isAdminOnlyLeaguePath('/league/admin/announcements')).toBe(true);
    expect(isAdminOnlyLeaguePath('/league/admin/awards/')).toBe(true);
    expect(isAdminOnlyLeaguePath('/league/admin/import/x')).toBe(true);
    expect(isAdminOnlyLeaguePath('/league/admin/players')).toBe(false);
    expect(isAdminOnlyLeaguePath('/league/admin/awardsx')).toBe(false);
  });
});

describe('disk walk', () => {
  it('should list every top-level (app) folder', () => {
    const folders = readdirSync(APP_GROUP_DIR).filter(
      (name) =>
        !name.startsWith('_') &&
        !name.startsWith('(') &&
        statSync(join(APP_GROUP_DIR, name)).isDirectory(),
    );
    expect(folders).toEqual(expect.arrayContaining(['dashboard', 'league']));
    for (const folder of folders) expect(WORKSPACE_PATH_KINDS).toHaveProperty([folder]);
  });

  it('should list every league page that resolves its league with preferAdmin', () => {
    const pages = pageFiles(join(APP_GROUP_DIR, 'league', 'admin')).filter((file) =>
      readFileSync(file, 'utf8').includes('preferAdmin: true'),
    );
    expect(pages.length).toBeGreaterThan(0);
    for (const file of pages) {
      const route = '/' + relative(APP_GROUP_DIR, join(file, '..')).split(sep).join('/');
      expect(isAdminOnlyLeaguePath(route)).toBe(true);
    }
  });
});

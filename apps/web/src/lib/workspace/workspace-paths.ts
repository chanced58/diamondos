/**
 * Maps each signed-in app route to the workspace kind (team, league or
 * organization) it belongs to. Pure and edge-safe: the middleware imports it.
 * A disk-walk test keeps `WORKSPACE_PATH_KINDS` in step with `src/app/(app)`.
 */
export type WorkspaceKind = 'team' | 'league' | 'organization';

type PathKind = WorkspaceKind | null | 'by-subpath';

/** One entry per top-level `(app)` folder; null = belongs to no workspace. */
export const WORKSPACE_PATH_KINDS: Readonly<Record<string, PathKind>> = {
  admin: 'by-subpath',
  analytics: 'team',
  bullpen: 'team',
  compliance: 'team',
  dashboard: 'team',
  games: 'team',
  goals: 'team',
  league: 'by-subpath',
  live: 'team',
  messages: 'team',
  organization: 'organization',
  players: 'by-subpath',
  practices: 'team',
  schedule: 'team',
  settings: null,
  teams: 'team',
  tournaments: 'team',
  training: null,
};

/** League pages that resolve their league with `preferAdmin: true`. */
export const ADMIN_ONLY_LEAGUE_PATHS: readonly string[] = [
  '/league/admin/announcements',
  '/league/admin/awards',
  '/league/admin/import',
  '/league/admin/registration',
];

function normalize(pathname: string): string {
  return pathname.replace(/\/+$/, '') || '/';
}

function segmentsOf(pathname: string): string[] {
  return normalize(pathname).split('/').filter(Boolean);
}

export function contextKindForPath(
  pathname: string,
  opts: { isPlatformAdmin: boolean },
): WorkspaceKind | null {
  const [first, second] = segmentsOf(pathname);
  if (!first || !Object.prototype.hasOwnProperty.call(WORKSPACE_PATH_KINDS, first)) return null;
  const kind = WORKSPACE_PATH_KINDS[first];
  if (kind !== 'by-subpath') return kind;
  if (first === 'league') {
    if (second === 'admin' || second === 'setup') return 'league';
    return second === undefined ? 'team' : null;
  }
  if (first === 'admin') return opts.isPlatformAdmin ? null : 'team';
  return null;
}

export function organizationSlugForPath(pathname: string): string | null {
  const [first, second] = segmentsOf(pathname);
  if (first !== 'organization' || !second) return null;
  try {
    return decodeURIComponent(second);
  } catch {
    return second;
  }
}

export function isAdminOnlyLeaguePath(pathname: string): boolean {
  const path = normalize(pathname);
  return ADMIN_ONLY_LEAGUE_PATHS.some((p) => path === p || path.startsWith(`${p}/`));
}

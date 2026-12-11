/**
 * The workspace a signed-in user last worked in (team, league or organization),
 * remembered in a cookie. Pure and edge-safe: the middleware imports it, so
 * nothing here may import `next/headers`. Every value is only a hint; readers
 * check it against what the user actually holds.
 */
export const ACTIVE_WORKSPACE_COOKIE = 'active-workspace';
export const WORKSPACE_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

/** Remembers which of their leagues a multi-league staff member is working on. */
export const ACTIVE_LEAGUE_COOKIE = 'active-league-id';

export type RememberedWorkspace =
  | { kind: 'team' }
  | { kind: 'league' }
  | { kind: 'organization'; slug: string };

const ORGANIZATION_PREFIX = 'organization:';

export function parseWorkspaceCookie(value: string | null | undefined): RememberedWorkspace | null {
  if (!value) return null;
  if (value === 'team') return { kind: 'team' };
  if (value === 'league') return { kind: 'league' };
  if (value.startsWith(ORGANIZATION_PREFIX)) {
    const slug = value.slice(ORGANIZATION_PREFIX.length);
    return slug ? { kind: 'organization', slug } : null;
  }
  return null;
}

export function formatWorkspaceCookie(workspace: RememberedWorkspace): string {
  return workspace.kind === 'organization'
    ? `${ORGANIZATION_PREFIX}${workspace.slug}`
    : workspace.kind;
}

/** True for Next's link prefetches, which must not change what is remembered. */
export function isPrefetchRequest(headers: Headers): boolean {
  if (headers.has('next-router-prefetch')) return true;
  return ['purpose', 'sec-purpose'].some((name) =>
    (headers.get(name) ?? '').toLowerCase().includes('prefetch'),
  );
}

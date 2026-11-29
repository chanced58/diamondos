import { cookies } from 'next/headers';

/** Remembers which of their leagues a multi-league staff member is working on. */
export const ACTIVE_LEAGUE_COOKIE = 'active-league-id';

/**
 * The league id the user last chose, or null. Only a hint: callers must check
 * it against the user's own seats (`pickLeagueSeat`), since it may be stale.
 */
export function readActiveLeagueId(): string | null {
  const value = cookies().get(ACTIVE_LEAGUE_COOKIE)?.value?.trim();
  return value ? value : null;
}

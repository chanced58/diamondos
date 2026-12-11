import { cookies } from 'next/headers';
import { ACTIVE_LEAGUE_COOKIE } from '@/lib/workspace/workspace-cookie';

export { ACTIVE_LEAGUE_COOKIE };

/**
 * The league id the user last chose, or null. Only a hint: callers must check
 * it against the user's own seats (`pickLeagueSeat`), since it may be stale.
 */
export function readActiveLeagueId(): string | null {
  const value = cookies().get(ACTIVE_LEAGUE_COOKIE)?.value?.trim();
  return value ? value : null;
}

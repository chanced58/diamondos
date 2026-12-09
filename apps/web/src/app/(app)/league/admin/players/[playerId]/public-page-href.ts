import { playerHref } from '@/lib/league-home/player-href';

/**
 * The player's public page (where league admins undo combines), for a league
 * admin of a league with a site slug; null otherwise.
 */
export function publicPlayerPageHref(
  league: { isLeagueAdmin: boolean; seat: { slug: string | null } },
  playerId: string,
): string | null {
  if (!league.isLeagueAdmin || !league.seat.slug) return null;
  return playerHref(league.seat.slug, playerId);
}

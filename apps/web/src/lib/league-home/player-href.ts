import { PLACEHOLDER_PREFIX } from '@baseball/shared';

/** URL of a player's page on a league's public site; null for a placeholder (no real player). */
export function playerHref(slug: string, playerId: string): string | null {
  if (playerId.startsWith(PLACEHOLDER_PREFIX)) return null;
  return `/l/${slug}/player/${playerId}`;
}

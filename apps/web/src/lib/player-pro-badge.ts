import type { PlayerProState } from '@/lib/player-pro-status';

/** The /players/me badge: where the player's Pro comes from, and a note during grace. */
export function proBadge(
  state: PlayerProState,
  formatDate: (iso: string) => string,
): { label: string; note: string | null } {
  if (state.source === 'own' || (state.source === 'override' && state.isPro)) {
    return { label: 'Player Pro · Active', note: null };
  }
  if (state.source === 'roster') {
    return { label: state.sourceName ? `Player Pro · Included with ${state.sourceName}` : 'Player Pro · Included with your team', note: null };
  }
  if (state.source === 'grace' && state.graceUntil) {
    return { label: `Player Pro · Included until ${formatDate(state.graceUntil)}`, note: "From a former team's plan." };
  }
  return { label: 'Free', note: null };
}

/** A date in UTC, since the server doesn't know the viewer's zone. */
export function formatProfileDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

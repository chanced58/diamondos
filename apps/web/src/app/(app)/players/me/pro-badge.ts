import type { PlayerProState } from '@/lib/player-pro-status';

/** The /players/me badge: where the player's Pro comes from, and a note during grace. */
export function proBadge(
  state: PlayerProState,
  formatDate: (iso: string) => string,
): { label: string; note: string | null } {
  if (state.source === 'own' || (state.source === 'override' && state.isPro)) {
    return { label: 'Pro · Active', note: null };
  }
  if (state.source === 'roster') {
    return { label: state.sourceName ? `Pro · Included with ${state.sourceName}` : 'Pro · Included with your team', note: null };
  }
  if (state.source === 'grace' && state.graceUntil) {
    return { label: `Pro · Included until ${formatDate(state.graceUntil)}`, note: "From a former team's plan." };
  }
  return { label: 'Free', note: null };
}

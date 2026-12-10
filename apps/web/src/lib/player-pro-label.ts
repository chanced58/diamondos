import type { PlayerProState } from '@/lib/player-pro-status';

/** Player Pro in words, for the platform admin pages. */
export function describePlayerPro(state: PlayerProState): string {
  switch (state.source) {
    case 'own':
      return 'Pro · own subscription';
    case 'roster':
      return `Pro · Included with ${state.sourceName ?? 'a plan'}`;
    case 'grace':
      return `Pro · grace until ${state.graceUntil ? new Date(state.graceUntil).toLocaleDateString() : 'it ends'}`;
    case 'override':
      return state.isPro ? 'Pro · forced on by an override' : 'Not Pro · forced off by an override';
    default:
      return 'Not Pro';
  }
}

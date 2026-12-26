import { hardHitField, type HardHitAnswer } from '@baseball/shared';

/**
 * The hard-hit answer for a result picked straight from a correction panel's
 * result buttons, which skip "How was it hit?". Only a sacrifice fly keeps it:
 * the others aren't batted balls, and a sacrifice bunt is never asked.
 */
export function directResultHardHit(eventType: string, hardHit: HardHitAnswer): { hardHit?: boolean } {
  return eventType === 'sacrifice_fly' ? hardHitField(hardHit) : {};
}

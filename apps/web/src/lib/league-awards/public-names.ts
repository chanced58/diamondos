import { publicDisplayName } from '@baseball/shared';

/** The parts of a winning player's name: live from `players` when the row exists, else null, plus the saved copy. */
export interface AwardPlayerNameParts {
  firstName: string | null;
  lastName: string | null;
  copiedName: string;
}

function nameParts(p: AwardPlayerNameParts): { firstName: string; lastName: string } {
  if (p.firstName !== null || p.lastName !== null) {
    return { firstName: p.firstName ?? '', lastName: p.lastName ?? '' };
  }
  const copy = p.copiedName.trim();
  const space = copy.indexOf(' ');
  return space < 0 ? { firstName: copy, lastName: '' } : { firstName: copy.slice(0, space), lastName: copy.slice(space + 1) };
}

/** A winner's name as the team page shows players: in full when signed in, "First L." when signed out. */
export function awardPlayerName(p: AwardPlayerNameParts, isAuthed: boolean): string {
  const parts = nameParts(p);
  if (!isAuthed) return publicDisplayName(parts);
  return `${parts.firstName.trim()} ${parts.lastName.trim()}`.trim();
}

/** Whether a winner's name links to the league player page: not when the row is gone, nor for an opted-out player signed out. */
export function awardPlayerLinkable(p: { playerId: string | null; optedOut: boolean }, isAuthed: boolean): boolean {
  if (!p.playerId) return false;
  return isAuthed || !p.optedOut;
}

/** What the scorer is told about a game's plays held because the game was imported (null when none). */
export function describeImportHold(heldCount: number): { label: string; explanation: string } | null {
  if (heldCount <= 0) return null;
  const plays = heldCount === 1 ? '1 play' : `${heldCount} plays`;
  return {
    label: `${plays} waiting · game imported from GameChanger`,
    explanation: 'These plays upload if a coach removes the GameChanger import on the web.',
  };
}

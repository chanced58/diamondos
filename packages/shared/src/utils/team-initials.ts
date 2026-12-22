/**
 * The letters a team's default logo shows when none is uploaded: the first
 * letter of the name's first two words ("Northside Huskies" is NH), or the first
 * two letters of a one-word name ("Huskies" is HU). Upper case; empty when the
 * name has no letter or number.
 */
export function teamInitials(name: string): string {
  const words = name
    .normalize('NFC')
    .split(/[\s\-/&]+/)
    .map((word) => word.match(/[\p{L}\p{N}]/gu) ?? [])
    .filter((letters) => letters.length > 0);
  const letters = words.length > 1 ? [words[0][0], words[1][0]] : (words[0] ?? []).slice(0, 2);
  return letters.join('').toUpperCase();
}

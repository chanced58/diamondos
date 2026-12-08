/**
 * A typed handle in the character set `player_profiles.handle` allows:
 * lowercase letters, numbers, `-` and `_`. Length is checked by
 * `HANDLE_REGEX` (`@baseball/shared`) after this.
 */
export function normalizePlayerHandle(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9_-]/g, '');
}

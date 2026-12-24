/** What the status loaders share. */

export const READ_TIMEOUT_MS = 5000;
export const DAY_MS = 24 * 60 * 60_000;

/** The message of a thrown or returned error, for the error log. */
export function errorMessage(reason: unknown): string {
  return String((reason as { message?: unknown } | null)?.message);
}

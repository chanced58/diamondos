import { SNAPSHOT_COUNT_KEYS } from '../league-snapshot/aggregate';

/**
 * Stats computed from a line's other keys rather than stored under their own:
 * `inputs` are the keys they read, `compute` gives null when the stat has no
 * value on the line (K/BB with no walks).
 */
const DERIVED_STATS: Record<string, { inputs: string[]; compute: (read: (key: string) => number | null) => number | null }> = {
  extraBaseHits: {
    inputs: ['doubles', 'triples', 'homeRuns'],
    compute: (read) => {
      const parts = [read('doubles'), read('triples'), read('homeRuns')];
      return parts.every((part) => part === null) ? null : parts.reduce<number>((sum, part) => sum + (part ?? 0), 0);
    },
  },
  strikeoutWalkRatio: {
    inputs: ['strikeoutsP', 'walksAllowed'],
    compute: (read) => {
      const strikeouts = read('strikeoutsP');
      const walks = read('walksAllowed');
      return strikeouts === null || walks === null || walks === 0 ? null : strikeouts / walks;
    },
  },
};

/** Keys a snapshot line carries only when its source records them (`SNAPSHOT_COUNT_KEYS`). */
const OPTIONAL_KEYS = new Set<string>(SNAPSHOT_COUNT_KEYS);

function rawValue(stats: unknown, field: string): number | null {
  if (stats == null || typeof stats !== 'object') return null;
  const raw = field.split('.').reduce<unknown>((acc, key) => {
    if (acc != null && typeof acc === 'object' && key in (acc as Record<string, unknown>)) {
      return (acc as Record<string, unknown>)[key];
    }
    return undefined;
  }, stats);
  return raw == null ? null : Number(raw);
}

/**
 * A stat's value on a snapshot line, computing derived stats (XBH, K/BB); null
 * when the line doesn't record it.
 */
export function readStatValue(stats: unknown, field: string): number | null {
  const derived = DERIVED_STATS[field];
  if (!derived) return rawValue(stats, field);
  return derived.compute((key) => rawValue(stats, key));
}

/** Read a (possibly dot-pathed or derived) stat field out of a snapshot `stats` object; 0 when missing. */
export function getStatValue(stats: unknown, field: string): number {
  return readStatValue(stats, field) ?? 0;
}

/**
 * Whether a stat rests on a count only some sources record (stolen bases, wins,
 * walks allowed), so a season can lack it altogether.
 */
export function isOptionalStat(field: string): boolean {
  return (DERIVED_STATS[field]?.inputs ?? [field]).some((key) => OPTIONAL_KEYS.has(key));
}

/** Whether a line records every key a stat reads. */
export function lineRecordsStat(stats: unknown, field: string): boolean {
  return (DERIVED_STATS[field]?.inputs ?? [field]).every((key) => {
    const value = rawValue(stats, key);
    return value !== null && Number.isFinite(value);
  });
}

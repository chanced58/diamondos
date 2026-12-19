import {
  MATCH_SUGGEST_THRESHOLD,
  normalizePersonName,
  scoreMatch,
  type MatchSource,
} from '../historical/player-matching';
import type { GameChangerPlayerLine } from './game-export';

export interface RosterMatchCandidate {
  playerId: string;
  firstName: string;
  lastName: string;
  jerseyNumber: number | null;
  /** False for a former player; still offered. */
  isActive: boolean;
}

export type RosterMatchReason = 'jersey_and_last_name' | 'full_name' | 'similar_name';

export interface RosterMatchSuggestion {
  line: number;
  playerId: string | null;
  reason: RosterMatchReason | null;
}

const NO_SUGGESTION = { playerId: null, reason: null } as const;

function jerseyOf(row: GameChangerPlayerLine): number | null {
  const text = row.jerseyNumber?.trim() ?? '';
  return /^\d+$/.test(text) ? Number(text) : null;
}

/** The one candidate a rule settles on: a single match, or the only active one among several. */
function settle(matches: readonly RosterMatchCandidate[]): RosterMatchCandidate | null {
  if (matches.length === 1) return matches[0];
  const active = matches.filter((c) => c.isActive);
  return active.length === 1 ? active[0] : null;
}

function suggestForRow(
  row: GameChangerPlayerLine,
  roster: readonly RosterMatchCandidate[],
): Omit<RosterMatchSuggestion, 'line'> {
  const last = normalizePersonName(row.lastName);
  const first = normalizePersonName(row.firstName);
  const jersey = jerseyOf(row);

  // A rule with several matches that can't be told apart stops the search:
  // a later, looser rule must not pick between them.
  const rules: Array<[RosterMatchReason, RosterMatchCandidate[]]> = [
    [
      'jersey_and_last_name',
      jersey === null || last === ''
        ? []
        : roster.filter((c) => c.jerseyNumber === jersey && normalizePersonName(c.lastName) === last),
    ],
    [
      'full_name',
      last === '' || first === ''
        ? []
        : roster.filter((c) => normalizePersonName(c.lastName) === last && normalizePersonName(c.firstName) === first),
    ],
  ];
  for (const [reason, matches] of rules) {
    if (matches.length === 0) continue;
    const chosen = settle(matches);
    return chosen ? { playerId: chosen.playerId, reason } : NO_SUGGESTION;
  }

  const source: MatchSource = { firstName: row.firstName, lastName: row.lastName, jerseyNumber: jersey };
  const scored = roster
    .map((candidate) => ({ candidate, score: scoreMatch(source, candidate).score }))
    .filter((s) => s.score >= MATCH_SUGGEST_THRESHOLD);
  if (scored.length === 0) return NO_SUGGESTION;
  const top = Math.max(...scored.map((s) => s.score));
  const chosen = settle(scored.filter((s) => s.score === top).map((s) => s.candidate));
  return chosen ? { playerId: chosen.playerId, reason: 'similar_name' } : NO_SUGGESTION;
}

/**
 * Suggests the roster player each file row most likely is. Never chooses
 * between equally good candidates, and a player suggested for two rows is
 * suggested for neither: the coach decides.
 */
export function suggestRosterMatches(
  rows: readonly GameChangerPlayerLine[],
  roster: readonly RosterMatchCandidate[],
): RosterMatchSuggestion[] {
  const suggestions = rows.map((row) => ({ line: row.line, ...suggestForRow(row, roster) }));
  const uses = new Map<string, number>();
  for (const s of suggestions) if (s.playerId) uses.set(s.playerId, (uses.get(s.playerId) ?? 0) + 1);
  return suggestions.map((s) =>
    s.playerId && (uses.get(s.playerId) ?? 0) > 1 ? { line: s.line, ...NO_SUGGESTION } : s,
  );
}

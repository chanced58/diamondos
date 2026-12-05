/**
 * ERA from an uploaded file, read as earned runs.
 *
 * Imported history stores counts only, so a file's ERA is used to fill in a
 * pitcher's earned runs when the file has no ER for them. ERA is per N innings,
 * and sources differ (a Home Team Online league export is per 9 while a
 * league's stat innings default to 7), so each file's N is read from its own
 * rows that carry ER, IP and ERA, and falls back to the league's setting.
 */
import { formatInningsPitched } from '../../utils/pitching-stats';
import type { NormalizedPlayerGameStatRow } from './types';

/** ERA prints to two decimals, like WHIP. */
export const ERA_TOLERANCE = 0.011;

/** Further than this from a whole number of earned runs, the ERA or its basis looks wrong. */
const WHOLE_EARNED_RUNS_TOLERANCE = 0.2;

/**
 * Why a file's ERA is read at its basis: `file` when its own rows showed it,
 * otherwise the league's setting was used because no row had ER, IP and ERA
 * (`no_complete_rows`), the rows fit more than one basis equally (`tie`, as
 * zero-ER rows always do), or they fit none of the candidates (`no_match`).
 */
export type EraBasisReason = 'file' | 'no_complete_rows' | 'tie' | 'no_match';

/** The innings basis an ERA is read at, and how it was chosen. */
export interface EraBasis {
  innings: number;
  reason: EraBasisReason;
}

/** The bases a file's ERA may be read at: the league's setting, 7 and 9. */
export function eraBasisCandidates(leagueInnings: number): number[] {
  return Array.from(new Set([leagueInnings, 7, 9]));
}

export interface EarnedRunsFill {
  row: NormalizedPlayerGameStatRow;
  filled: boolean;
  problem: string | null;
}

/**
 * The innings per game a file's ERA is per: whichever of the league's setting,
 * 7 and 9 matches the most rows that carry ER, IP and ERA. No such row, a
 * tie, or rows that match none give the league's setting.
 *
 * @param fallback the league's stat innings
 */
export function inferEraInnings(rows: NormalizedPlayerGameStatRow[], fallback: number): EraBasis {
  const candidates = eraBasisCandidates(fallback);
  let completeRows = 0;
  const matches = new Map<number, number>(candidates.map((innings) => [innings, 0]));
  for (const row of rows) {
    const era = row.published?.era;
    const er = row.pitching?.er;
    const ipOuts = row.pitching?.ipOuts;
    if (era === undefined || er === undefined || ipOuts === undefined || ipOuts <= 0) continue;
    completeRows += 1;
    for (const innings of candidates) {
      if (Math.abs((er * innings * 3) / ipOuts - era) <= ERA_TOLERANCE) {
        matches.set(innings, (matches.get(innings) ?? 0) + 1);
      }
    }
  }
  if (completeRows === 0) return { innings: fallback, reason: 'no_complete_rows' };
  const best = Math.max(...matches.values());
  if (best === 0) return { innings: fallback, reason: 'no_match' };
  const leaders = candidates.filter((innings) => matches.get(innings) === best);
  if (leaders.length > 1) return { innings: fallback, reason: 'tie' };
  return { innings: leaders[0], reason: 'file' };
}

/**
 * Fill in a row's missing ER from its ERA and innings pitched, consuming the
 * ERA (a filled row has nothing left to check it against). A row with ER, with
 * no ERA, or with no pitching at all (a batter in a mixed file) comes back as it
 * was. Never changes the row it is given.
 */
export function fillEarnedRunsFromEra(row: NormalizedPlayerGameStatRow, innings: number): EarnedRunsFill {
  const era = row.published?.era;
  const pitching = row.pitching;
  if (era === undefined || !pitching || pitching.er !== undefined) return { row, filled: false, problem: null };
  if (era < 0) {
    return { row, filled: false, problem: `ERA ${era.toFixed(2)} isn't a valid ERA, so earned runs weren't filled in` };
  }

  const ipOuts = pitching.ipOuts;
  if (ipOuts === undefined || ipOuts <= 0) {
    // A 0.00 ERA with no innings pitched means no earned runs: nothing to fill in, nothing wrong.
    if (era === 0) return { row, filled: false, problem: null };
    return {
      row,
      filled: false,
      problem: `ERA ${era.toFixed(2)} can't fill in earned runs without innings pitched`,
    };
  }

  const exact = (era * ipOuts) / (3 * innings);
  const earnedRuns = Math.round(exact);
  const { era: _consumed, ...otherRates } = row.published ?? {};
  void _consumed;
  const filledRow: NormalizedPlayerGameStatRow = { ...row, pitching: { ...pitching, er: earnedRuns } };
  if (Object.keys(otherRates).length > 0) filledRow.published = otherRates;
  else delete filledRow.published;

  const problem =
    Math.abs(exact - earnedRuns) > WHOLE_EARNED_RUNS_TOLERANCE
      ? `ERA ${era.toFixed(2)} over ${formatInningsPitched(ipOuts)} innings doesn't come to a whole number of earned runs at ${innings} innings a game`
      : null;
  return { row: filledRow, filled: true, problem };
}

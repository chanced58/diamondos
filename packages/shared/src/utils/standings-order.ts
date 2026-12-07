/** The counts a standings row is ranked by. */
export interface StandingsRecord {
  wins: number;
  losses: number;
  pct: number;
}

/**
 * Default standings order: most wins, then the better win percentage, then fewer
 * losses (a 4–3–1 team ahead of a 4–4 team). Shared by the /league page, its
 * Your Rank and the mobile League screen so they always agree.
 */
export function compareStandingsRecord(a: StandingsRecord, b: StandingsRecord): number {
  return b.wins - a.wins || compareStandingsTiebreak(a, b);
}

/**
 * What decides teams with equal wins: the better win percentage, then fewer
 * losses. Always better record first, whichever way the wins column is sorted.
 */
export function compareStandingsTiebreak(a: StandingsRecord, b: StandingsRecord): number {
  return b.pct - a.pct || a.losses - b.losses;
}

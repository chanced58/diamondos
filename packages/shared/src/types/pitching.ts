export interface CountStat {
  /** Plate appearances ending at this count (balls-in-play + strikeouts; excludes walks and HBPs) */
  atBats: number;
  hits: number;
  /** hits / atBats; may be NaN when atBats === 0 — display as "---" */
  average: number;
}

export interface PitchingStats {
  playerId: string;
  playerName: string;
  gamesAppeared: number;

  /** Raw outs recorded while pitching. Display as Math.floor(n/3) + '.' + (n % 3) */
  inningsPitchedOuts: number;

  totalPitches: number;
  strikes: number;
  balls: number;
  /** strikes / totalPitches; NaN when every pitch was imported, as the other pitch rates are */
  strikePercentage: number;

  /** Pitches that were strikes on the very first pitch of an at-bat */
  firstPitchStrikes: number;
  /** firstPitchStrikes / totalPAs */
  firstPitchStrikePercentage: number;

  /** Plate appearances where the ball count reached 3 at any point */
  threeBallCountPAs: number;
  /** Plate appearances that began with 3 straight balls (3-0 count) */
  threeZeroCountPAs: number;
  totalPAs: number;
  /** threeBallCountPAs / totalPAs */
  threeBallCountPercentage: number;
  /** threeZeroCountPAs / totalPAs */
  threeZeroCountPercentage: number;

  /** Plate appearances finished against this pitcher. Absent when the source has no plays (imported or hand-entered lines). */
  battersFaced?: number;

  /**
   * Pitches from imported GameChanger lines, which say only how many. Kept
   * apart from `totalPitches`, the denominator of the strike percentage; show
   * `pitchesThrown`. Absent with no imported line.
   */
  importedPitches?: number;
  /** An imported line had no pitch count, so the total is at least `pitchesThrown` (`formatPitchesThrown` marks it). */
  importedPitchesIncomplete?: boolean;
  /** Batters faced in imported lines, null when one didn't say. Show `battersFacedTotal`. */
  importedBattersFaced?: number | null;

  hitsAllowed: number;
  runsAllowed: number;
  earnedRunsAllowed: number;
  walksAllowed: number;
  strikeouts: number;
  hitBatters: number;
  wildPitches: number;

  /**
   * (earnedRunsAllowed * N) / inningsPitched, N the innings per game the
   * stats were derived with: the league's `gameLength.statInnings` (9 for
   * adult leagues), else 7. Infinity when inningsPitched === 0.
   */
  era: number;
  /** (walksAllowed + hitsAllowed) / inningsPitched */
  whip: number;
  /** Strikeouts per N innings, N as for `era` (the name predates per-league N). */
  strikeoutsPerSeven: number;
  /** Walks per N innings, N as for `era`. */
  walksPerSeven: number;

  /**
   * Batting average against at each count.
   * Keys are "balls-strikes", e.g. "0-0", "1-2", "3-2".
   * All 12 valid counts are always present.
   */
  baByCount: Record<string, CountStat>;
}

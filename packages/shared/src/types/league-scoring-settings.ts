/**
 * League-wide scoring feature flags.
 *
 * Persisted at `leagues.scoring_settings` as JSONB. Defaults preserve the
 * platform's current behavior — every existing league reads as if all flags
 * are at their defaults until the league admin opens the Settings portal.
 */
export interface LeagueScoringSettings {
  lineup: {
    allowExpanded: boolean;
    maxBatters: number;
    allowMidGameExtension: boolean;
    allowMidGameContraction: boolean;
    continuousBattingOrder: boolean;
  };
  guests: {
    allowed: boolean;
    countTowardStatsDefault: boolean;
  };
  gameLength: {
    maxInnings: number;
    /**
     * Innings in the league's regulation game for rate stats: ERA, K/N and
     * BB/N are per this many innings (7 for high school and youth, 9 for
     * adult). Separate from `maxInnings` so existing leagues, whose
     * `maxInnings` defaults to 9, keep their per-7 numbers.
     */
    statInnings: number;
    mercy: {
      enabled: boolean;
      runDiff: number;
      afterInning: number;
    };
    runCap: {
      enabled: boolean;
      value: number;
    };
    tiebreakerExtras: {
      enabled: boolean;
      startBase: 1 | 2 | 3;
      fromInning: number;
    };
  };
  substitutions: {
    courtesyRunnerForCatcherPitcher: boolean;
  };
  rules: {
    droppedThirdStrike: boolean;
  };
  compliance: {
    defaultPitchRuleId: string | null;
  };
  scorekeeping: {
    /**
     * When true, both teams may independently score the same game (paired
     * games). The home team's log stays canonical; conflicts between the two
     * logs are surfaced after the game is marked done. Requires the opponent
     * to be a linked InningLink team; otherwise this is a no-op.
     */
    dualScorekeeper: boolean;
  };
}

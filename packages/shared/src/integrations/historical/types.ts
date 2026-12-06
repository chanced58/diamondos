/**
 * League historical-data import — adapter + normalized-row contract.
 *
 * A separate contract from the training-session `IntegrationAdapter` (this
 * imports a league's past seasons, not training rows). Adapters are PURE — no
 * network, no DB — so they run in the browser, on the server and in unit tests.
 *
 * Each uploaded file is classified on its own (a batting file and a pitching
 * file reuse headers like H, R and SO with different meanings), gets its own
 * source-column → internal-field mapping, and may cover every team in the
 * league through a Team column. `buildPlayerStatImport` (player-stat-import.ts)
 * then merges a player's batting and pitching lines for the same team.
 */

/** Platforms the importer reads. The id is stored in `import_batches.source_platform`. */
export type HistoricalImportPlatform = 'home_team';

export type HistoricalCategory = 'rosters' | 'player_stats' | 'team_stats' | 'game_scores';

export const HISTORICAL_CATEGORIES: readonly HistoricalCategory[] = [
  'rosters',
  'player_stats',
  'team_stats',
  'game_scores',
];

/**
 * What a player-stats file holds. Decides which alias table proposes its
 * mapping: in a batting file "H" is hits, in a pitching file hits allowed.
 * `mixed` is one file carrying both, with distinct pitching headers (HA, RA…).
 */
export type HistoricalStatKind = 'batting' | 'pitching' | 'mixed';

/** A source-column → internal-field map for one file. */
export type ColumnMapping = Record<string, string>;

/** One uploaded file after parsing and classification. */
export interface ParsedImportFile {
  fileName: string;
  category: HistoricalCategory;
  /** Set for player_stats files only. */
  statKind: HistoricalStatKind | null;
  columns: string[];
  rows: Record<string, string>[];
  /** Spreadsheet line of each row (the header is line 1), parallel to rows. */
  lines: number[];
}

export interface SkippedImportFile {
  fileName: string;
  reason: string;
}

/** Output of parsing the uploaded files. */
export interface ParsedSource {
  files: ParsedImportFile[];
  skippedFiles: SkippedImportFile[];
  detectedCategories: HistoricalCategory[];
}

export interface NormalizedRosterRow {
  externalPlayerId: string | null;
  firstName: string;
  lastName: string;
  jerseyNumber: number | null;
  primaryPosition: string | null;
  bats: string | null;
  throws: string | null;
  dateOfBirth: string | null; // YYYY-MM-DD
  graduationYear: number | null;
}

export interface BattingCounts {
  pa?: number; ab?: number; r?: number; h?: number;
  '2b'?: number; '3b'?: number; hr?: number; rbi?: number;
  bb?: number; so?: number; hbp?: number; sf?: number; sh?: number;
  sb?: number; cs?: number;
}

export interface PitchingCounts {
  /** Games pitched (a season line's G in a pitching file). */
  g?: number; gs?: number; cg?: number;
  w?: number; l?: number; sv?: number; svo?: number;
  ipOuts?: number; bf?: number;
  pitches?: number; strikes?: number; balls?: number;
  h?: number; r?: number; er?: number; hr?: number;
  bb?: number; ibb?: number; so?: number;
  hbp?: number; wp?: number;
}

export interface FieldingCounts {
  po?: number; a?: number; e?: number;
}

/**
 * Rate stats as the source file printed them. Never stored: the importer
 * recomputes them from the counts and flags rows that disagree, which catches
 * a column mapped to the wrong field. ERA also fills in a row's missing ER.
 */
export interface PublishedRates {
  avg?: number;
  obp?: number;
  slg?: number;
  ops?: number;
  whip?: number;
  /** Opponents' batting average. */
  oba?: number;
  era?: number;
}

export interface NormalizedPlayerGameStatRow {
  externalPlayerId: string | null;
  externalGameId: string | null;
  playerName: string;
  firstName: string;
  lastName: string;
  /** A parenthetical the source put after the name, e.g. "Coach". */
  nameNote: string | null;
  jerseyNumber: number | null;
  /** The team as the file names it, cleaned (null when the file has no team column). */
  sourceTeam: string | null;
  /** The file marked the team with an asterisk ("Dodgers*"). */
  sourceTeamMarked: boolean;
  seasonYear: number;
  seasonLabel: string | null;
  gameDate: string | null; // YYYY-MM-DD; null for season-summary rows
  opponentLabel: string | null;
  isSeasonSummary: boolean;
  /** Games played from the row's G/GP column, null when it has none. */
  gamesPlayed: number | null;
  batting?: BattingCounts;
  pitching?: PitchingCounts;
  fielding?: FieldingCounts;
  published?: PublishedRates;
}

export interface NormalizedTeamGameStatRow {
  externalGameId: string | null;
  teamName: string;
  seasonYear: number;
  seasonLabel: string | null;
  gameDate: string | null;
  opponentLabel: string | null;
  isSeasonSummary: boolean;
  gamesPlayed: number;
  wins?: number;
  losses?: number;
  ties?: number;
  runsFor?: number;
  runsAgainst?: number;
  teamStats?: Record<string, number>;
}

/**
 * One row of a game-by-game scores file: one team's side of one game. A game
 * has two such rows, which `buildGameScores` (game-score-import.ts) pairs.
 */
export interface NormalizedGameScoreRow {
  externalGameId: string | null;
  /** The row's team, cleaned (`cleanSourceTeam`). */
  teamName: string;
  /** The row's opponent, cleaned (`cleanSourceTeam`). */
  opponentName: string;
  gameDate: string | null; // YYYY-MM-DD
  /** Local wall-clock start, 'HH:MM' 24-hour. */
  gameTime: string | null;
  location: string | null;
  round: string | null;
  homeAway: 'home' | 'away' | null;
  /** The result text as the file has it (W, L, FW, PPD…). */
  result: string | null;
  runs: number | null;
  hits: number | null;
  errors: number | null;
  /**
   * Runs, hits or errors values that aren't a whole number from 0 to 32767
   * (read as null above); absent when there are none.
   */
  invalidCounts?: { field: 'runs' | 'hits' | 'errors'; value: string }[];
}

export interface HistoricalImportFile {
  name: string;
  bytes: Uint8Array | string;
}

export interface HistoricalSeasonContext {
  seasonYear: number;
  seasonLabel: string | null;
}

/** internalField → accepted source-header aliases. Matched case- and
 *  punctuation-insensitively against a file's headers to propose its mapping. */
export type FieldAliasTable = Record<string, string[]>;

/**
 * Pure adapter for one source platform.
 *
 *   files → detectAndParse() → ParsedSource (one entry per file)
 *         → aliasesFor(file) proposes each file's mapping; the admin corrects it
 *         → normalize{Roster,PlayerStat,TeamStat}(rawRow, mapping) → normalized row
 */
export interface HistoricalImportAdapter {
  readonly platform: HistoricalImportPlatform;
  detectAndParse(files: HistoricalImportFile[]): ParsedSource;
  /** Alias table that proposes a file's mapping. */
  aliasesFor(category: HistoricalCategory, statKind: HistoricalStatKind | null): FieldAliasTable;
  /** Every internal field a file of this category can map a column to. */
  fieldOptions(category: HistoricalCategory): string[];
  normalizeRoster(row: Record<string, string>, mapping: ColumnMapping): NormalizedRosterRow | null;
  normalizePlayerStat(
    row: Record<string, string>,
    mapping: ColumnMapping,
    seasonContext: HistoricalSeasonContext,
  ): NormalizedPlayerGameStatRow | null;
  normalizeTeamStat(
    row: Record<string, string>,
    mapping: ColumnMapping,
    seasonContext: HistoricalSeasonContext,
  ): NormalizedTeamGameStatRow | null;
  /** One side of one game from a game scores file; null when the team or opponent is blank. */
  normalizeGameScore(row: Record<string, string>, mapping: ColumnMapping): NormalizedGameScoreRow | null;
}

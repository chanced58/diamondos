import type { BattingStats } from '../types/batting';
import type { PitchingStats } from '../types/pitching';
import { finalizeBattingRates } from './batting-stats';
import { finalizePitchingRates } from './pitching-stats';
import { conflictKey, type ReconciliationOverride, type ScoreConflict } from './reconcile-scorelogs';

type Side = 'home' | 'away';

/** Where the result of a league game comes from. */
export type ResultSource =
  | { kind: 'none' }
  | { kind: 'manual' }
  | { kind: 'single'; side: Side }
  | { kind: 'dual'; scoreFrom: Side; playerLineFrom: ReadonlyMap<string, Side> }
  /**
   * At least one counting book is an import (a GameChanger summary), which
   * holds only its own team's players: each team's player lines come from the
   * book named for it (null = no book speaks for that team), the score from
   * `scoreFrom`.
   */
  | { kind: 'per_side'; scoreFrom: Side; playerLinesFrom: { home: Side | null; away: Side | null } };

export interface BookState {
  completed: boolean;
  eventCount: number;
  /** The book is an import (`isImportedBook`); absent reads as a live book. */
  imported?: boolean;
}

/**
 * Whether a team's row of a league game holds a finished book of its own: its
 * team completed it, so it carries no written league result (`result_source`
 * `paired` / `manual`). A row completed by a written result may still be
 * receiving its team's live events; its book counts only once the team
 * finalizes it and the result source is cleared.
 */
export function isFinishedBook(row: { status: string; result_source: string | null } | null): boolean {
  return row !== null && row.status === 'completed' && row.result_source === null;
}

/** A scorebook counts only when its game is completed and it recorded events. */
function bookCounts(book: BookState): boolean {
  return book.completed && book.eventCount > 0;
}

/** Keys of the overrides in which the home coach took the away book's value. */
function awayOverrideKeys(overrides: readonly ReconciliationOverride[]): Set<string> {
  return new Set(overrides.filter((o) => o.useAwayValue).map((o) => o.key));
}

function dualSource(
  conflicts: readonly ScoreConflict[],
  overrides: readonly ReconciliationOverride[],
): Extract<ResultSource, { kind: 'dual' }> {
  const awayKeys = awayOverrideKeys(overrides);
  let scoreFrom: Side = 'home';
  const playerLineFrom = new Map<string, Side>();
  for (const conflict of conflicts) {
    if (!awayKeys.has(conflictKey(conflict))) continue;
    if (conflict.kind === 'final_score') scoreFrom = 'away';
    else if (conflict.kind === 'player_batting' || conflict.kind === 'player_pitching') {
      playerLineFrom.set(conflict.playerId, 'away');
    }
  }
  return { kind: 'dual', scoreFrom, playerLineFrom };
}

function otherSide(side: Side): Side {
  return side === 'home' ? 'away' : 'home';
}

/**
 * The book a team's player lines come from when a counting book is an import:
 * its own book when that counts, else the other book when it counts and is
 * live (a live book records both teams' players), else none.
 */
function playerLinesSource(team: Side, books: Record<Side, BookState>): Side | null {
  if (bookCounts(books[team])) return team;
  const other = otherSide(team);
  return bookCounts(books[other]) && !books[other].imported ? other : null;
}

function perSideSource(
  books: Record<Side, BookState>,
  reconciliation: { conflicts: ScoreConflict[]; overrides: ReconciliationOverride[] } | null,
): ResultSource {
  const homeCounts = bookCounts(books.home);
  const awayCounts = bookCounts(books.away);
  let scoreFrom: Side = homeCounts ? 'home' : 'away';
  if (homeCounts && awayCounts) {
    const { conflicts = [], overrides = [] } = reconciliation ?? {};
    scoreFrom = dualSource(conflicts, overrides).scoreFrom;
  }
  return {
    kind: 'per_side',
    scoreFrom,
    playerLinesFrom: { home: playerLinesSource('home', books), away: playerLinesSource('away', books) },
  };
}

/**
 * Decide which result counts for a league game. Scorebooks always beat a
 * hand-entered result; with both books, the home book is canonical except where
 * the home coach accepted the away value. When a counting book is an import,
 * each team is credited from its own book (`per_side`).
 */
export function selectResultSource(input: {
  home: BookState;
  away: BookState;
  reconciliation: { conflicts: ScoreConflict[]; overrides: ReconciliationOverride[] } | null;
  hasManualResult: boolean;
}): ResultSource {
  const homeCounts = bookCounts(input.home);
  const awayCounts = bookCounts(input.away);
  const importCounts = (homeCounts && input.home.imported === true) || (awayCounts && input.away.imported === true);
  if (importCounts) return perSideSource({ home: input.home, away: input.away }, input.reconciliation);
  if (homeCounts && awayCounts) {
    const { conflicts = [], overrides = [] } = input.reconciliation ?? {};
    return dualSource(conflicts, overrides);
  }
  if (homeCounts) return { kind: 'single', side: 'home' };
  if (awayCounts) return { kind: 'single', side: 'away' };
  return input.hasManualResult ? { kind: 'manual' } : { kind: 'none' };
}

/** A team's W-L-T record and run differential. */
export interface TeamRecord {
  wins: number;
  losses: number;
  ties: number;
  runsFor: number;
  runsAgainst: number;
  winPct: number;
}

export interface LeagueGameResult {
  homeTeamId: string;
  awayTeamId: string;
  homeRuns: number;
  awayRuns: number;
  /** Set when the game was forfeited: that team is credited the win. */
  forfeitWinnerTeamId: string | null;
}

function emptyRecord(): TeamRecord {
  return { wins: 0, losses: 0, ties: 0, runsFor: 0, runsAgainst: 0, winPct: 0 };
}

function recordFor(records: Map<string, TeamRecord>, teamId: string): TeamRecord {
  const existing = records.get(teamId);
  if (existing) return existing;
  const created = emptyRecord();
  records.set(teamId, created);
  return created;
}

function addPlayedGame(record: TeamRecord, runsFor: number, runsAgainst: number): void {
  record.runsFor += runsFor;
  record.runsAgainst += runsAgainst;
  if (runsFor > runsAgainst) record.wins++;
  else if (runsFor < runsAgainst) record.losses++;
  else record.ties++;
}

/**
 * Tally W/L/T and runs per team from league game results. A forfeit is a win
 * for the winner and a loss for the other team, with no runs added. Teams in
 * `teamIds` are seeded so teams without games still appear.
 */
export function computeLeagueGameStandings(
  results: readonly LeagueGameResult[],
  teamIds: readonly string[],
): Map<string, TeamRecord> {
  const records = new Map<string, TeamRecord>();
  for (const teamId of teamIds) records.set(teamId, emptyRecord());

  for (const game of results) {
    const home = recordFor(records, game.homeTeamId);
    const away = recordFor(records, game.awayTeamId);
    if (game.forfeitWinnerTeamId) {
      const homeWon = game.forfeitWinnerTeamId === game.homeTeamId;
      (homeWon ? home : away).wins++;
      (homeWon ? away : home).losses++;
      continue;
    }
    addPlayedGame(home, game.homeRuns, game.awayRuns);
    addPlayedGame(away, game.awayRuns, game.homeRuns);
  }

  for (const record of records.values()) {
    const games = record.wins + record.losses + record.ties;
    record.winPct = games === 0 ? 0 : Number((record.wins / games).toFixed(4));
  }
  return records;
}

/** One game's result for one team. */
export type TeamGameOutcome = 'W' | 'L' | 'T';

/**
 * A team's current streak from its results in the order played: "W3" after
 * three straight wins, "L1", "T2"; '' before its first game. A tie is its own
 * streak, as on the web /league standings.
 */
export function formatCurrentStreak(outcomes: readonly TeamGameOutcome[]): string {
  const last = outcomes[outcomes.length - 1];
  if (!last) return '';
  let count = 0;
  for (let i = outcomes.length - 1; i >= 0 && outcomes[i] === last; i--) count++;
  return `${last}${count}`;
}

/** Each team's outcome in one league game: a forfeit is a win and a loss, whatever the runs. */
function leagueGameOutcomes(game: LeagueGameResult): [TeamGameOutcome, TeamGameOutcome] {
  if (game.forfeitWinnerTeamId) {
    return game.forfeitWinnerTeamId === game.homeTeamId ? ['W', 'L'] : ['L', 'W'];
  }
  if (game.homeRuns > game.awayRuns) return ['W', 'L'];
  if (game.homeRuns < game.awayRuns) return ['L', 'W'];
  return ['T', 'T'];
}

/**
 * Each team's current streak ({@link formatCurrentStreak}) from league game
 * results in the order they were played, oldest first. Teams without a game
 * are absent (their streak is '').
 */
export function computeLeagueGameStreaks(results: readonly LeagueGameResult[]): Map<string, string> {
  const outcomes = new Map<string, TeamGameOutcome[]>();
  const push = (teamId: string, outcome: TeamGameOutcome) => {
    const list = outcomes.get(teamId) ?? [];
    list.push(outcome);
    outcomes.set(teamId, list);
  };
  for (const game of results) {
    const [home, away] = leagueGameOutcomes(game);
    push(game.homeTeamId, home);
    push(game.awayTeamId, away);
  }
  return new Map([...outcomes].map(([teamId, list]) => [teamId, formatCurrentStreak(list)]));
}

/** A batting line typed in by hand for a game nobody scored pitch by pitch. */
export interface ManualBattingLine {
  playerId: string;
  ab: number;
  r: number;
  h: number;
  doubles: number;
  triples: number;
  hr: number;
  rbi: number;
  bb: number;
  so: number;
  hbp: number;
  sf: number;
  sb: number;
}

function lineToBattingStats(line: ManualBattingLine): BattingStats {
  const stats: BattingStats = {
    playerId: line.playerId,
    playerName: '',
    gamesAppeared: 1,
    plateAppearances: line.ab + line.bb + line.hbp + line.sf,
    atBats: line.ab,
    runs: line.r,
    hits: line.h,
    doubles: line.doubles,
    triples: line.triples,
    homeRuns: line.hr,
    rbi: line.rbi,
    walks: line.bb,
    strikeouts: line.so,
    hitByPitch: line.hbp,
    sacrificeFlies: line.sf,
    sacrificeHits: 0,
    stolenBases: line.sb,
    avg: NaN,
    obp: NaN,
    slg: NaN,
    ops: NaN,
    iso: NaN,
    babip: NaN,
    kPct: NaN,
    bbPct: NaN,
    woba: NaN,
    battedBalls: 0,
    hardHitBalls: 0,
    hardHitPct: NaN,
    qab: 0,
    qabPct: NaN,
    // A hand-entered line has no pitch-level data, so it stays out of the QAB rate.
    qabPlateAppearances: 0,
  };
  finalizeBattingRates(stats);
  return stats;
}

/** Batting stats per player from hand-entered lines (several lines for one player are summed). */
export function manualLinesToBattingStats(lines: readonly ManualBattingLine[]): Map<string, BattingStats> {
  const byPlayer = new Map<string, BattingStats>();
  for (const line of lines) {
    const stats = lineToBattingStats(line);
    const existing = byPlayer.get(line.playerId);
    byPlayer.set(line.playerId, existing ? mergeBattingStats(existing, stats) : stats);
  }
  return byPlayer;
}

const BATTING_COUNT_KEYS = [
  'gamesAppeared',
  'plateAppearances',
  'atBats',
  'runs',
  'hits',
  'doubles',
  'triples',
  'homeRuns',
  'rbi',
  'walks',
  'strikeouts',
  'hitByPitch',
  'sacrificeFlies',
  'sacrificeHits',
  'battedBalls',
  'hardHitBalls',
  'qab',
] as const satisfies readonly (keyof BattingStats)[];

/** Sum two batting lines' counts and recompute the rates the way the reducer does. */
export function mergeBattingStats(a: BattingStats, b: BattingStats): BattingStats {
  const merged: BattingStats = { ...a, playerName: a.playerName || b.playerName };
  for (const key of BATTING_COUNT_KEYS) merged[key] = a[key] + b[key];
  merged.stolenBases =
    a.stolenBases !== undefined && b.stolenBases !== undefined ? a.stolenBases + b.stolenBases : undefined;
  merged.qabPlateAppearances =
    (a.qabPlateAppearances ?? a.plateAppearances) + (b.qabPlateAppearances ?? b.plateAppearances);
  finalizeBattingRates(merged);
  return merged;
}

const PITCHING_COUNT_KEYS = [
  'gamesAppeared',
  'inningsPitchedOuts',
  'totalPitches',
  'strikes',
  'balls',
  'firstPitchStrikes',
  'threeBallCountPAs',
  'threeZeroCountPAs',
  'totalPAs',
  'hitsAllowed',
  'runsAllowed',
  'earnedRunsAllowed',
  'walksAllowed',
  'strikeouts',
  'hitBatters',
  'wildPitches',
] as const satisfies readonly (keyof PitchingStats)[];

/**
 * Sum two pitching lines' counts and recompute the rates the way the reducer
 * does, per `inningsPerGame` innings (the league's `getStatInnings`, else 7).
 */
export function mergePitchingStats(a: PitchingStats, b: PitchingStats, inningsPerGame?: number): PitchingStats {
  const merged: PitchingStats = { ...a, playerName: a.playerName || b.playerName, baByCount: {} };
  for (const key of PITCHING_COUNT_KEYS) merged[key] = a[key] + b[key];
  if (a.battersFaced === undefined || b.battersFaced === undefined) delete merged.battersFaced;
  else merged.battersFaced = a.battersFaced + b.battersFaced;
  if (a.importedPitches !== undefined || b.importedPitches !== undefined) {
    merged.importedPitches = (a.importedPitches ?? 0) + (b.importedPitches ?? 0);
    if (a.importedPitchesIncomplete || b.importedPitchesIncomplete) merged.importedPitchesIncomplete = true;
    merged.importedBattersFaced =
      a.importedBattersFaced === null || b.importedBattersFaced === null
        ? null
        : (a.importedBattersFaced ?? 0) + (b.importedBattersFaced ?? 0);
  }
  const noCount = { atBats: 0, hits: 0, average: NaN };
  for (const count of new Set([...Object.keys(a.baByCount), ...Object.keys(b.baByCount)])) {
    const left = a.baByCount[count] ?? noCount;
    const right = b.baByCount[count] ?? noCount;
    merged.baByCount[count] = {
      atBats: left.atBats + right.atBats,
      hits: left.hits + right.hits,
      average: NaN,
    };
  }
  finalizePitchingRates(merged, inningsPerGame);
  return merged;
}

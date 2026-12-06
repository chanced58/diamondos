/**
 * Game-by-game scores files: pair each game's two rows (one from each team's
 * side) into one game.
 *
 * Pure, run by `buildHistoricalImport` for `game_scores` files, so the preview
 * and the commit pair the same way. A game is stored once, in
 * `historical_games`, with both teams resolved through the import's team map.
 *
 * Rules (docs/superpowers/specs/2026-12-05-league-history-game-scores-design.md):
 * - rows group by game id, else by date, time and the two teams;
 * - a pair is exactly two rows, each naming the other as opponent;
 * - runs decide the outcome when both sides have them, else the result column;
 * - a forfeit is a win and a loss with no score;
 * - a game nobody played (no runs and no result, or postponed) is skipped quietly.
 */
import type { HistoricalSeasonContext, NormalizedGameScoreRow, ParsedImportFile } from './types';
import type { ImportIssue } from './player-stat-import';
import { sourceTeamKey } from './player-matching';

export interface ImportedGameSide {
  /** The team as the file names it, cleaned. */
  sourceTeam: string;
  sourceTeamKey: string;
  runs: number | null;
  hits: number | null;
  errors: number | null;
}

export interface ImportedGame {
  /** `<fileName>#<game id>`, or `<fileName>#<date>|<time>|<team key>|<team key>` without a game id. */
  externalGameId: string;
  seasonYear: number;
  seasonLabel: string | null;
  gameDate: string | null;
  gameTime: string | null;
  location: string | null;
  round: string | null;
  isPlayoff: boolean;
  isForfeit: boolean;
  outcome: 'home' | 'away' | 'tie';
  home: ImportedGameSide;
  away: ImportedGameSide;
  sourceFile: string;
}

/** What the review step shows about a scores import. */
export interface GameCounts {
  /** Games built, regular season. */
  regularSeason: number;
  /** Games built, playoffs. */
  playoffs: number;
  /** Built games that were forfeits. */
  forfeits: number;
  /** Games nobody played (no score, or postponed), skipped quietly. */
  notPlayed: number;
  /** Games left out for a problem, each with a warning. */
  leftOut: number;
}

export function emptyGameCounts(): GameCounts {
  return { regularSeason: 0, playoffs: 0, forfeits: 0, notPlayed: 0, leftOut: 0 };
}

/** A game is a playoff game unless its round is blank or says "regular". */
export function isPlayoffRound(round: string | null): boolean {
  const text = round?.trim().toLowerCase() ?? '';
  return text !== '' && !text.includes('regular');
}

type Side = 'win' | 'loss' | 'unknown';

type ParsedResult =
  | { kind: 'blank' }
  | { kind: 'notPlayed' }
  | { kind: 'forfeit'; side: Side }
  | { kind: 'win' | 'loss' | 'tie' }
  | { kind: 'unknown' };

function forfeitSide(text: string): Side {
  if (/^(fw|w)/.test(text) || /\b(win|won)\b/.test(text)) return 'win';
  if (/^(fl|l)/.test(text) || /\b(loss|lost|lose)\b/.test(text)) return 'loss';
  return 'unknown';
}

function parseResult(value: string | null): ParsedResult {
  const text = value?.trim().toLowerCase() ?? '';
  if (!text) return { kind: 'blank' };
  // Schedule placeholders for a game with no result yet.
  if (/^(tbd|tba|n\/a|-+)$/.test(text)) return { kind: 'notPlayed' };
  if (text.includes('forfeit') || /^f[wl]?$/.test(text)) return { kind: 'forfeit', side: forfeitSide(text) };
  if (/^(ppd|postponed|cancel|rain|susp)/.test(text)) return { kind: 'notPlayed' };
  // The first word only: "W", "Won", "W 10-9"; not "Washout" or "TBD".
  const word = text.split(/[^a-z]+/)[0];
  if (/^(w|win|won)$/.test(word)) return { kind: 'win' };
  if (/^(l|loss|lost)$/.test(word)) return { kind: 'loss' };
  if (/^(t|tie|tied)$/.test(word)) return { kind: 'tie' };
  return { kind: 'unknown' };
}

/** The row's own win or loss, if its result says one. */
function plainSide(result: ParsedResult): Side {
  if (result.kind === 'win') return 'win';
  if (result.kind === 'loss') return 'loss';
  if (result.kind === 'forfeit') return result.side;
  return 'unknown';
}

const OPPOSITE: Record<Side, Side> = { win: 'loss', loss: 'win', unknown: 'unknown' };

interface IndexedRow {
  row: NormalizedGameScoreRow;
  line: number;
  teamKey: string;
  opponentKey: string;
  result: ParsedResult;
}

function isUnplayed(rows: IndexedRow[]): boolean {
  if (rows.some((r) => r.result.kind === 'notPlayed')) return true;
  return rows.every((r) => r.row.runs === null && r.result.kind === 'blank');
}

function firstOf<T>(rows: IndexedRow[], pick: (row: NormalizedGameScoreRow) => T | null): T | null {
  for (const r of rows) {
    const value = pick(r.row);
    if (value !== null) return value;
  }
  return null;
}

function groupKey(r: IndexedRow): string {
  if (r.row.externalGameId) return `id:${r.row.externalGameId}`;
  const teams = [r.teamKey, r.opponentKey].sort();
  return `at:${r.row.gameDate ?? ''}|${r.row.gameTime ?? ''}|${teams[0]}|${teams[1]}`;
}

function externalIdFor(fileName: string, rows: IndexedRow[]): string {
  const first = rows[0];
  if (first.row.externalGameId) return `${fileName}#${first.row.externalGameId}`;
  return `${fileName}#${groupKey(first).slice('at:'.length)}`;
}

function gameLabel(rows: IndexedRow[]): string {
  const first = rows[0].row;
  const lines = rows.map((r) => r.line).join(', ');
  const where = `line${rows.length === 1 ? '' : 's'} ${lines}`;
  if (first.externalGameId) return `Game ${first.externalGameId} (${where})`;
  const date = first.gameDate ? ` on ${first.gameDate}` : '';
  return `The ${first.teamName}–${first.opponentName} game${date} (${where})`;
}

function sideOf(r: IndexedRow, keepRuns: boolean): ImportedGameSide {
  return {
    sourceTeam: r.row.teamName,
    sourceTeamKey: r.teamKey,
    runs: keepRuns ? r.row.runs : null,
    hits: r.row.hits,
    errors: r.row.errors,
  };
}

type Outcome = ImportedGame['outcome'];

/** The winner of a forfeit, or a reason it can't be told. */
function forfeitOutcome(away: IndexedRow, home: IndexedRow): Outcome | null {
  const bare = (r: IndexedRow) => r.result.kind === 'forfeit' && r.result.side === 'unknown';
  let awaySide = plainSide(away.result);
  let homeSide = plainSide(home.result);
  if (bare(away)) awaySide = OPPOSITE[homeSide];
  if (bare(home)) homeSide = OPPOSITE[awaySide];
  if (awaySide === 'win' && homeSide === 'loss') return 'away';
  if (awaySide === 'loss' && homeSide === 'win') return 'home';
  return null;
}

/** The outcome the result column gives, when the two rows agree. */
function resultOutcome(away: IndexedRow, home: IndexedRow): Outcome | null {
  const a = away.result.kind;
  const h = home.result.kind;
  if (a === 'win' && h === 'loss') return 'away';
  if (a === 'loss' && h === 'win') return 'home';
  if (a === 'tie' && h === 'tie') return 'tie';
  return null;
}

/** Whether a row's W/L/T contradicts the outcome the runs gave. */
function contradicts(r: IndexedRow, isHome: boolean, outcome: Outcome): boolean {
  const kind = r.result.kind;
  if (kind !== 'win' && kind !== 'loss' && kind !== 'tie') return false;
  const expected = outcome === 'tie' ? 'tie' : (outcome === 'home') === isHome ? 'win' : 'loss';
  return kind !== expected;
}

/** A round name compared without case or surrounding spaces. */
function roundKey(round: string): string {
  return round.trim().toLowerCase();
}

/**
 * Whether the first row is the home team, from the two rows' home/away
 * columns: either row's designation settles it when the other is blank or
 * agrees. Null when neither says, or they contradict each other.
 */
function homeFromDesignations(
  first: NormalizedGameScoreRow['homeAway'],
  second: NormalizedGameScoreRow['homeAway'],
): boolean | null {
  const fromFirst = first === null ? null : first === 'home';
  const fromSecond = second === null ? null : second === 'away';
  if (fromFirst === null) return fromSecond;
  if (fromSecond === null || fromSecond === fromFirst) return fromFirst;
  return null;
}

/**
 * Pair a scores file's rows into games.
 *
 * @param rows the file's rows normalized by the adapter, parallel to `file.rows`
 */
export function buildGameScores(
  file: ParsedImportFile,
  rows: (NormalizedGameScoreRow | null)[],
  season: HistoricalSeasonContext,
): { games: ImportedGame[]; counts: GameCounts; issues: ImportIssue[] } {
  const games: ImportedGame[] = [];
  const counts = emptyGameCounts();
  const issues: ImportIssue[] = [];
  const issue = (line: number | null, severity: ImportIssue['severity'], message: string) =>
    issues.push({ fileName: file.fileName, line, playerName: null, severity, message });

  const groups = new Map<string, IndexedRow[]>();
  rows.forEach((row, index) => {
    const line = file.lines[index] ?? index + 2;
    if (!row) {
      issue(line, 'note', 'Row has no team or opponent and was left out.');
      return;
    }
    const indexed: IndexedRow = {
      row,
      line,
      teamKey: sourceTeamKey(row.teamName),
      opponentKey: sourceTeamKey(row.opponentName),
      result: parseResult(row.result),
    };
    const key = groupKey(indexed);
    const group = groups.get(key);
    if (group) group.push(indexed);
    else groups.set(key, [indexed]);
  });

  for (const group of groups.values()) {
    const label = gameLabel(group);
    const leaveOut = (reason: string) => {
      counts.leftOut += 1;
      issue(group[0].line, 'warning', `${label}: ${reason}; the game was left out.`);
    };

    if (group.length === 1) {
      leaveOut("the other team's row is missing");
      continue;
    }
    if (group.length > 2) {
      leaveOut(`it has ${group.length} rows instead of two`);
      continue;
    }
    const [first, second] = group;
    if (
      first.teamKey === second.teamKey ||
      first.teamKey !== second.opponentKey ||
      second.teamKey !== first.opponentKey
    ) {
      leaveOut("the two rows' teams and opponents don't match each other");
      continue;
    }
    // A bad runs value can't decide a game; a bad hits or errors value is dropped.
    const badRuns = group.flatMap((r) =>
      (r.row.invalidCounts ?? []).filter((c) => c.field === 'runs').map((c) => ({ r, value: c.value })),
    );
    if (badRuns.length > 0) {
      const { r, value } = badRuns[0];
      leaveOut(`${r.row.teamName}'s runs "${value}" isn't a whole number of 0 or more`);
      continue;
    }
    if (isUnplayed(group)) {
      counts.notPlayed += 1;
      continue;
    }
    for (const r of group) {
      for (const bad of r.row.invalidCounts ?? []) {
        issue(
          r.line,
          'warning',
          `${label}: ${r.row.teamName}'s ${bad.field} "${bad.value}" isn't a whole number of 0 or more and was left blank.`,
        );
      }
    }
    // A game is in the standings or not: two rows that disagree can't say which.
    const [firstRound, secondRound] = [first.row.round, second.row.round];
    if (firstRound && secondRound && isPlayoffRound(firstRound) !== isPlayoffRound(secondRound)) {
      leaveOut(`one row says the round is "${firstRound}" and the other "${secondRound}"`);
      continue;
    }
    if (firstRound && secondRound && roundKey(firstRound) !== roundKey(secondRound)) {
      issue(
        first.line,
        'warning',
        `${label}: one row says the round is "${firstRound}" and the other "${secondRound}"; "${firstRound}" was used.`,
      );
    }

    // One row's home or away settles both; the fallback is only for none or a contradiction.
    const firstIsHome = homeFromDesignations(first.row.homeAway, second.row.homeAway);
    let away = first;
    let home = second;
    if (firstIsHome === true) {
      away = second;
      home = first;
    } else if (firstIsHome === null) {
      issue(
        first.line,
        'warning',
        `${label}: home and away unclear; ${second.row.teamName} was taken as the home team.`,
      );
    }

    const isForfeit = away.result.kind === 'forfeit' || home.result.kind === 'forfeit';
    const bothRuns = away.row.runs !== null && home.row.runs !== null;
    let outcome: Outcome | null;
    if (isForfeit) {
      outcome = forfeitOutcome(away, home);
      if (!outcome) {
        leaveOut("it is marked a forfeit but the rows don't say who won");
        continue;
      }
    } else if (bothRuns) {
      const awayRuns = away.row.runs as number;
      const homeRuns = home.row.runs as number;
      outcome = awayRuns > homeRuns ? 'away' : homeRuns > awayRuns ? 'home' : 'tie';
      if (contradicts(away, false, outcome) || contradicts(home, true, outcome)) {
        issue(
          first.line,
          'warning',
          `${label}: the result column disagrees with the runs (${awayRuns}–${homeRuns}); the runs were used.`,
        );
      }
    } else {
      outcome = resultOutcome(away, home);
      if (!outcome) {
        leaveOut("it has no score and the results don't agree on who won");
        continue;
      }
    }

    const keepRuns = !isForfeit && bothRuns;
    const round = firstOf(group, (r) => r.round);
    const game: ImportedGame = {
      externalGameId: externalIdFor(file.fileName, group),
      seasonYear: season.seasonYear,
      seasonLabel: season.seasonLabel,
      gameDate: firstOf(group, (r) => r.gameDate),
      gameTime: firstOf(group, (r) => r.gameTime),
      location: firstOf(group, (r) => r.location),
      round,
      isPlayoff: isPlayoffRound(round),
      isForfeit,
      outcome,
      home: sideOf(home, keepRuns),
      away: sideOf(away, keepRuns),
      sourceFile: file.fileName,
    };
    if (game.gameDate && Number(game.gameDate.slice(0, 4)) !== season.seasonYear) {
      issue(
        first.line,
        'note',
        `${label} is dated ${game.gameDate}, outside ${season.seasonYear}; it is imported into the ${season.seasonYear} season.`,
      );
    }
    games.push(game);
    if (game.isPlayoff) counts.playoffs += 1;
    else counts.regularSeason += 1;
    if (game.isForfeit) counts.forfeits += 1;
  }

  return { games, counts, issues };
}

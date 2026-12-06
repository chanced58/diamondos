/**
 * The ingestion step shared by the preview and the commit: turn parsed files
 * plus their confirmed column mappings into one stat line per player, team and
 * season (or game), with data checks and the list of teams the files name.
 *
 * Pure, so the server runs the exact same merge when it previews an import and
 * when it commits it from the stored files.
 */
import type {
  BattingCounts,
  ColumnMapping,
  FieldingCounts,
  HistoricalImportAdapter,
  NormalizedPlayerGameStatRow,
  NormalizedTeamGameStatRow,
  ParsedImportFile,
  PitchingCounts,
  HistoricalSeasonContext,
} from './types';
import { sourceIdentityKey, sourceTeamKey } from './player-matching';
import { DEFAULT_STAT_INNINGS } from '../../constants/baseball';
import {
  ERA_TOLERANCE,
  eraBasisCandidates,
  fillEarnedRunsFromEra,
  inferEraInnings,
  type EraBasis,
} from './era-basis';
import { buildGameScores, emptyGameCounts, type GameCounts, type ImportedGame } from './game-score-import';

export interface ImportIssue {
  fileName: string;
  /** Spreadsheet line number (the header is line 1); null for whole-file issues. */
  line: number | null;
  playerName: string | null;
  /** `warning`: the numbers look wrong. `note`: worth knowing, nothing wrong. */
  severity: 'warning' | 'note';
  message: string;
}

/** One player's merged line: a season (or one game) for one team. */
export interface ImportedPlayerLine {
  /** The id stats link through: the source's player id, else derived from name and team. */
  externalPlayerId: string;
  playerName: string;
  firstName: string;
  lastName: string;
  jerseyNumber: number | null;
  sourceTeam: string | null;
  /** sourceTeamKey of sourceTeam; '' when the row has no team. */
  sourceTeamKey: string;
  seasonYear: number;
  seasonLabel: string | null;
  externalGameId: string | null;
  gameDate: string | null;
  opponentLabel: string | null;
  isSeasonSummary: boolean;
  gamesPlayed: number;
  batting?: BattingCounts;
  pitching?: PitchingCounts;
  fielding?: FieldingCounts;
  sourceFiles: string[];
}

export interface ImportedTeamLine extends NormalizedTeamGameStatRow {
  sourceFile: string;
}

/** A team named by the files, for mapping to a league team. */
export interface SourceTeamSummary {
  /** sourceTeamKey of the name; '' for rows with no team. */
  key: string;
  /** The name as the files spell it; '' for rows with no team. */
  name: string;
  players: number;
  teamRows: number;
  /** Games from scores files the team played in (as either side). */
  games: number;
  /** The source marked the team with an asterisk on at least one row. */
  marked: boolean;
}

export interface HistoricalImportBuild {
  playerLines: ImportedPlayerLine[];
  teamLines: ImportedTeamLine[];
  /** One per game from game scores files, its two rows paired. */
  gameLines: ImportedGame[];
  gameCounts: GameCounts;
  sourceTeams: SourceTeamSummary[];
  issues: ImportIssue[];
  /** Which league totals every contributing file maps a column for. */
  coverage: ImportCoverage;
}

/**
 * The id a player's stats link through. Exports without a player-id column
 * get one from the name and team, so the same person on the same team gets
 * the same id in every season's import.
 */
export function playerExternalId(row: {
  externalPlayerId: string | null;
  playerName: string;
  sourceTeam: string | null;
}): string {
  if (row.externalPlayerId) return row.externalPlayerId;
  const name = sourceIdentityKey(row.playerName);
  return row.sourceTeam ? `syn:${name}@${sourceTeamKey(row.sourceTeam)}` : `syn:${name}`;
}

/**
 * The longest source player id and team key the import carries end to end
 * (`reconcileDecisionSchema`, `teamMapEntrySchema`). A row beyond them is left
 * out with a warning rather than truncated, which could merge two players.
 */
export const MAX_IMPORT_PLAYER_ID_LENGTH = 300;
export const MAX_IMPORT_TEAM_KEY_LENGTH = 150;

const AVG_TOLERANCE = 0.0015;
const WHIP_TOLERANCE = 0.011;
const OBP_TOLERANCE = 0.0015;
const SLG_TOLERANCE = 0.0015;
const OPS_TOLERANCE = 0.0025;
const OBA_TOLERANCE = 0.0015;

/** On-base percentage, when every count it needs is present and AB+BB+HBP+SF > 0. */
function computedObp(b: BattingCounts): number | undefined {
  const { h, ab, bb, hbp, sf } = b;
  if (h === undefined || ab === undefined || bb === undefined || hbp === undefined || sf === undefined) {
    return undefined;
  }
  const chances = ab + bb + hbp + sf;
  return chances > 0 ? (h + bb + hbp) / chances : undefined;
}

/** Slugging (total bases over at-bats), when every count it needs is present and AB > 0. */
function computedSlg(b: BattingCounts): number | undefined {
  const { h, ab, hr } = b;
  const doubles = b['2b'];
  const triples = b['3b'];
  if (h === undefined || ab === undefined || doubles === undefined || triples === undefined || hr === undefined) {
    return undefined;
  }
  if (ab === 0) return undefined;
  return (h + doubles + 2 * triples + 3 * hr) / ab;
}

/** Opponents' batting average, H/(BF−BB−HBP): pitchers' sacrifices aren't kept. */
function computedOba(p: PitchingCounts): number | undefined {
  const { h, bf, bb, hbp } = p;
  if (h === undefined || bf === undefined || bb === undefined || hbp === undefined) return undefined;
  const atBats = bf - bb - hbp;
  return atBats > 0 ? h / atBats : undefined;
}

/** A mismatch message for a three-decimal rate, or null when it agrees. */
function rateMismatch(
  label: string,
  formula: string,
  published: number | undefined,
  computed: number | undefined,
  tolerance: number,
): string | null {
  if (published === undefined || computed === undefined) return null;
  if (Math.abs(computed - published) <= tolerance) return null;
  return `the file's ${label} ${published.toFixed(3)} doesn't match ${formula} ${computed.toFixed(3)}`;
}

/**
 * Arithmetic checks on one normalized row; each message names what is off.
 *
 * @param eraInnings the innings per game the file's ERA is per
 */
export function checkPlayerStatRow(
  row: NormalizedPlayerGameStatRow,
  eraInnings: number = DEFAULT_STAT_INNINGS,
): string[] {
  const problems: string[] = [];
  // Each check needs every count it compares: a column the file doesn't have
  // is missing, not zero.
  const b = row.batting;
  if (b) {
    if (b.h !== undefined && b.ab !== undefined && b.h > b.ab) {
      problems.push(`more hits (${b.h}) than at-bats (${b.ab})`);
    }
    const extraBaseColumns = [b['2b'], b['3b'], b.hr].filter((v): v is number => v !== undefined);
    const extraBaseHits = extraBaseColumns.reduce((sum, v) => sum + v, 0);
    if (b.h !== undefined && extraBaseColumns.length > 0 && extraBaseHits > b.h) {
      problems.push(`more extra-base hits (${extraBaseHits}) than hits (${b.h})`);
    }
    if (b.pa !== undefined && b.ab !== undefined && b.ab > b.pa) {
      problems.push(`more at-bats (${b.ab}) than plate appearances (${b.pa})`);
    }
    const avg = row.published?.avg;
    if (avg !== undefined && b.h !== undefined && b.ab !== undefined && b.ab > 0) {
      const computed = b.h / b.ab;
      if (Math.abs(computed - avg) > AVG_TOLERANCE) {
        problems.push(`the file's AVG ${avg.toFixed(3)} doesn't match H/AB ${computed.toFixed(3)}`);
      }
    }
    const obp = computedObp(b);
    const slg = computedSlg(b);
    const ops = obp !== undefined && slg !== undefined ? obp + slg : undefined;
    for (const problem of [
      rateMismatch('OBP', '(H+BB+HBP)/(AB+BB+HBP+SF)', row.published?.obp, obp, OBP_TOLERANCE),
      rateMismatch('SLG', 'TB/AB', row.published?.slg, slg, SLG_TOLERANCE),
      rateMismatch('OPS', 'OBP+SLG', row.published?.ops, ops, OPS_TOLERANCE),
    ]) {
      if (problem) problems.push(problem);
    }
  }
  const p = row.pitching;
  if (p) {
    if (p.er !== undefined && p.r !== undefined && p.er > p.r) {
      problems.push(`more earned runs (${p.er}) than runs (${p.r})`);
    }
    const whip = row.published?.whip;
    if (whip !== undefined && p.h !== undefined && p.bb !== undefined && p.ipOuts !== undefined && p.ipOuts > 0) {
      const computed = (p.h + p.bb) / (p.ipOuts / 3);
      if (Math.abs(computed - whip) > WHIP_TOLERANCE) {
        problems.push(`the file's WHIP ${whip.toFixed(2)} doesn't match (H+BB)/IP ${computed.toFixed(2)}`);
      }
    }
    const era = row.published?.era;
    if (era !== undefined && p.er !== undefined && p.ipOuts !== undefined && p.ipOuts > 0) {
      const computed = (p.er * eraInnings * 3) / p.ipOuts;
      if (Math.abs(computed - era) > ERA_TOLERANCE) {
        problems.push(`the file's ERA ${era.toFixed(2)} doesn't match ER×${eraInnings}/IP ${computed.toFixed(2)}`);
      }
    }
    const obaProblem = rateMismatch('OBA', 'H/(BF−BB−HBP)', row.published?.oba, computedOba(p), OBA_TOLERANCE);
    if (obaProblem) problems.push(obaProblem);
  }
  return problems;
}

/** The whole-file note saying which innings basis the file's ERA is read at. */
function eraBasisNote(fileName: string, basis: EraBasis, leagueInnings: number): ImportIssue {
  const reason = eraBasisReasonText(basis, leagueInnings);
  return {
    fileName,
    line: null,
    playerName: null,
    severity: 'note',
    message: `ERA in ${fileName} is read as per ${basis.innings} innings, ${reason}.`,
  };
}

function eraBasisReasonText(basis: EraBasis, leagueInnings: number): string {
  switch (basis.reason) {
    case 'file':
      return "which matches the file's earned runs and innings";
    case 'no_complete_rows':
      return "the league's setting; the file has no earned runs to check it against";
    case 'tie':
      return "the league's setting; the file's earned runs fit more than one basis";
    case 'no_match':
      return `the league's setting; the file's ERA doesn't match its earned runs and innings at ${orList(eraBasisCandidates(leagueInnings))} innings a game`;
  }
}

/** "7 or 9", "6, 7 or 9". */
function orList(values: number[]): string {
  if (values.length < 2) return values.join('');
  return `${values.slice(0, -1).join(', ')} or ${values[values.length - 1]}`;
}

function grainKey(row: { externalGameId: string | null; gameDate: string | null }): string {
  return row.externalGameId ?? row.gameDate ?? 'season';
}

/** A row's spreadsheet line (the header is line 1). */
function lineOf(file: ParsedImportFile, index: number): number {
  return file.lines[index] ?? index + 2;
}

/** Two jersey numbers can belong to one player unless both are known and differ. */
function jerseysAgree(a: number | null, b: number | null): boolean {
  return a === null || b === null || a === b;
}

/** Room an id keeps for the `#<jersey>` that tells namesakes apart. */
const NAMESAKE_SUFFIX_RESERVE = 8;

/** A merged line while its games played may still be unknown. */
type LineInProgress = Omit<ImportedPlayerLine, 'gamesPlayed'> & { gamesPlayed: number | null };

/** One source player on one team: their jersey and a line per season or game. */
interface PlayerIdentity {
  jerseyNumber: number | null;
  lines: Map<string, LineInProgress>;
}

function mergeInto(
  line: LineInProgress,
  row: NormalizedPlayerGameStatRow,
  fileName: string,
  sourceLine: number,
  issues: ImportIssue[],
): void {
  const duplicate = (what: string) =>
    issues.push({
      fileName,
      line: sourceLine,
      playerName: row.playerName,
      severity: 'warning',
      message: `${row.playerName} has a second ${what} line${row.sourceTeam ? ` for ${row.sourceTeam}` : ''}; only the first is imported.`,
    });

  if (row.batting) {
    if (line.batting) {
      duplicate('batting');
    } else {
      line.batting = row.batting;
      // A batting line's G is games played overall; it outranks any other G.
      if (row.gamesPlayed !== null) line.gamesPlayed = row.gamesPlayed;
    }
  } else if (row.gamesPlayed !== null && line.gamesPlayed === null) {
    line.gamesPlayed = row.gamesPlayed;
  }
  if (row.pitching) {
    if (line.pitching) duplicate('pitching');
    else line.pitching = row.pitching;
  }
  if (row.fielding && !line.fielding) line.fielding = row.fielding;
  if (line.jerseyNumber === null) line.jerseyNumber = row.jerseyNumber;
  if (!line.sourceFiles.includes(fileName)) line.sourceFiles.push(fileName);
}

function newLine(row: NormalizedPlayerGameStatRow, externalPlayerId: string, teamKey: string): LineInProgress {
  return {
    externalPlayerId,
    playerName: row.playerName,
    firstName: row.firstName,
    lastName: row.lastName,
    jerseyNumber: row.jerseyNumber,
    sourceTeam: row.sourceTeam,
    sourceTeamKey: teamKey,
    seasonYear: row.seasonYear,
    seasonLabel: row.seasonLabel,
    externalGameId: row.externalGameId,
    gameDate: row.gameDate,
    opponentLabel: row.opponentLabel,
    isSeasonSummary: row.isSeasonSummary,
    gamesPlayed: null,
    sourceFiles: [],
  };
}

function addSourceTeam(
  teams: Map<string, SourceTeamSummary>,
  name: string | null,
  marked: boolean,
): SourceTeamSummary {
  const key = name ? sourceTeamKey(name) : '';
  let team = teams.get(key);
  if (!team) {
    team = { key, name: name ?? '', players: 0, teamRows: 0, games: 0, marked: false };
    teams.set(key, team);
  }
  if (marked) team.marked = true;
  return team;
}

/**
 * Normalize, check and merge the player and team stat files.
 *
 * @param files       the parsed files to import (other categories are ignored)
 * @param mappings    each file's confirmed mapping, keyed by file name
 * @param statInnings the league's stat innings: the ERA basis when a file can't show its own
 */
export function buildHistoricalImport(
  adapter: HistoricalImportAdapter,
  files: ParsedImportFile[],
  mappings: Record<string, ColumnMapping>,
  season: HistoricalSeasonContext,
  statInnings: number = DEFAULT_STAT_INNINGS,
): HistoricalImportBuild {
  const issues: ImportIssue[] = [];
  // Players by source id and team. More than one only when a file without
  // player ids names two players the same on one team with different jersey
  // numbers; each keeps one line per season (or game).
  const identities = new Map<string, PlayerIdentity[]>();
  const teamLines: ImportedTeamLine[] = [];
  const gameLines: ImportedGame[] = [];
  const gameCounts = emptyGameCounts();
  const teams = new Map<string, SourceTeamSummary>();

  for (const file of files) {
    const mapping = mappings[file.fileName] ?? {};

    if (file.category === 'player_stats') {
      const normalized = file.rows.map((raw) => adapter.normalizePlayerStat(raw, mapping, season));
      const withRows = normalized.filter((row): row is NormalizedPlayerGameStatRow => row !== null);
      const eraBasis = inferEraInnings(withRows, statInnings);
      if (withRows.some((row) => row.published?.era !== undefined)) {
        issues.push(eraBasisNote(file.fileName, eraBasis, statInnings));
      }
      // Lines (player, team and game or season) whose ER came from ERA; a duplicate row adds none.
      const filledLines = new Set<string>();
      normalized.forEach((normalizedRow, index) => {
        const sourceLine = lineOf(file, index);
        if (!normalizedRow) {
          issues.push({
            fileName: file.fileName,
            line: sourceLine,
            playerName: null,
            severity: 'note',
            message: 'Row has no player name and was left out.',
          });
          return;
        }
        const fill = fillEarnedRunsFromEra(normalizedRow, eraBasis.innings);
        const row = fill.row;
        const externalPlayerId = playerExternalId(row);
        const teamKey = row.sourceTeam ? sourceTeamKey(row.sourceTeam) : '';
        if (
          externalPlayerId.length > MAX_IMPORT_PLAYER_ID_LENGTH - NAMESAKE_SUFFIX_RESERVE ||
          teamKey.length > MAX_IMPORT_TEAM_KEY_LENGTH
        ) {
          issues.push({
            fileName: file.fileName,
            line: sourceLine,
            playerName: row.playerName.slice(0, 60),
            severity: 'warning',
            message: "This row's player id, name or team is too long to import and was left out.",
          });
          return;
        }
        const problems = fill.problem ? [fill.problem] : [];
        problems.push(...checkPlayerStatRow(row, eraBasis.innings));
        for (const problem of problems) {
          issues.push({
            fileName: file.fileName,
            line: sourceLine,
            playerName: row.playerName,
            severity: 'warning',
            message: `${row.playerName}: ${problem}.`,
          });
        }
        if (row.nameNote) {
          issues.push({
            fileName: file.fileName,
            line: sourceLine,
            playerName: row.playerName,
            severity: 'note',
            message: `${row.playerName} is listed with "(${row.nameNote})"; the note is left off the name.`,
          });
        }
        addSourceTeam(teams, row.sourceTeam, row.sourceTeamMarked);

        // One player per source id and team (a source id that played for two
        // teams is two lines). A synthetic id is only a name: a different
        // jersey number on the same team is a different player, across every
        // game of the import. A blank number joins the first player.
        const identityKey = `${externalPlayerId}|${teamKey}`;
        const group = identities.get(identityKey) ?? [];
        let identity = row.externalPlayerId
          ? group[0]
          : group.find((candidate) => jerseysAgree(candidate.jerseyNumber, row.jerseyNumber));
        if (!identity) {
          identity = { jerseyNumber: row.jerseyNumber, lines: new Map() };
          group.push(identity);
          identities.set(identityKey, group);
        }
        if (identity.jerseyNumber === null) identity.jerseyNumber = row.jerseyNumber;
        const grain = grainKey(row);
        if (fill.filled) filledLines.add(`${identityKey}|${row.jerseyNumber ?? ''}|${grain}`);
        let line = identity.lines.get(grain);
        if (!line) {
          line = newLine(row, externalPlayerId, teamKey);
          identity.lines.set(grain, line);
        }
        mergeInto(line, row, file.fileName, sourceLine, issues);
      });
      if (filledLines.size > 0) {
        const count = filledLines.size;
        issues.push({
          fileName: file.fileName,
          line: null,
          playerName: null,
          severity: 'note',
          message: `Earned runs on ${count} pitching line${count === 1 ? '' : 's'} in ${file.fileName} were worked out from ERA.`,
        });
      }
    }

    if (file.category === 'team_stats') {
      file.rows.forEach((raw, index) => {
        const row = adapter.normalizeTeamStat(raw, mapping, season);
        if (!row) {
          issues.push({
            fileName: file.fileName,
            line: lineOf(file, index),
            playerName: null,
            severity: 'note',
            message: 'Row has no team name and was left out.',
          });
          return;
        }
        if (sourceTeamKey(row.teamName).length > MAX_IMPORT_TEAM_KEY_LENGTH) {
          issues.push({
            fileName: file.fileName,
            line: lineOf(file, index),
            playerName: null,
            severity: 'warning',
            message: "This row's team name is too long to import and was left out.",
          });
          return;
        }
        addSourceTeam(teams, row.teamName, false).teamRows += 1;
        teamLines.push({ ...row, sourceFile: file.fileName });
      });
    }

    if (file.category === 'game_scores') {
      const rows = file.rows.map((raw) => adapter.normalizeGameScore(raw, mapping));
      const built = buildGameScores(file, rows, season);
      issues.push(...built.issues);
      for (const key of Object.keys(gameCounts) as (keyof GameCounts)[]) gameCounts[key] += built.counts[key];
      for (const game of built.games) {
        if (
          game.home.sourceTeamKey.length > MAX_IMPORT_TEAM_KEY_LENGTH ||
          game.away.sourceTeamKey.length > MAX_IMPORT_TEAM_KEY_LENGTH
        ) {
          gameCounts.leftOut += 1;
          if (game.isPlayoff) gameCounts.playoffs -= 1;
          else gameCounts.regularSeason -= 1;
          if (game.isForfeit) gameCounts.forfeits -= 1;
          issues.push({
            fileName: file.fileName,
            line: null,
            playerName: null,
            severity: 'warning',
            message: `A game in ${file.fileName} names a team too long to import and was left out.`,
          });
          continue;
        }
        addSourceTeam(teams, game.home.sourceTeam, false).games += 1;
        addSourceTeam(teams, game.away.sourceTeam, false).games += 1;
        gameLines.push(game);
      }
    }
  }

  for (const group of identities.values()) {
    for (const identity of group) {
      for (const line of identity.lines.values()) {
        if (line.jerseyNumber === null) line.jerseyNumber = identity.jerseyNumber;
      }
    }
    if (group.length < 2) continue;
    // Namesakes are told apart by number in their ids, the same way in every
    // game and every season's import, whichever came first in the file.
    for (const identity of group) {
      for (const line of identity.lines.values()) {
        line.externalPlayerId = `${line.externalPlayerId}#${identity.jerseyNumber ?? ''}`;
      }
    }
    const first = group[0].lines.values().next().value as LineInProgress;
    issues.push({
      fileName: first.sourceFiles[0] ?? '',
      line: null,
      playerName: first.playerName,
      severity: 'note',
      message: `${group.length} players named ${first.playerName}${first.sourceTeam ? ` on ${first.sourceTeam}` : ''} have different jersey numbers (${group.map((i) => (i.jerseyNumber === null ? 'none' : `#${i.jerseyNumber}`)).join(', ')}) and are imported as different players.`,
    });
  }
  // A line with no G anywhere falls back to games pitched, then to one.
  const playerLines: ImportedPlayerLine[] = Array.from(identities.values()).flatMap((group) =>
    group.flatMap((identity) =>
      Array.from(identity.lines.values()).map((line) => ({
        ...line,
        gamesPlayed: line.gamesPlayed ?? line.pitching?.g ?? 1,
      })),
    ),
  );
  for (const line of playerLines) {
    addSourceTeam(teams, line.sourceTeam, false).players += 1;
  }

  const sourceTeams = Array.from(teams.values()).sort((a, b) => a.name.localeCompare(b.name));
  return {
    playerLines,
    teamLines,
    gameLines,
    gameCounts,
    sourceTeams,
    issues,
    coverage: importCoverage(files, mappings),
  };
}

const BATTING_TOTAL_KEYS = ['ab', 'h', 'r', 'hr', 'bb', 'so'] as const;
const PITCHING_TOTAL_KEYS = ['outs', 'h', 'r', 'hr', 'bb', 'so', 'w', 'l'] as const;
type BattingTotalKey = (typeof BATTING_TOTAL_KEYS)[number];
type PitchingTotalKey = (typeof PITCHING_TOTAL_KEYS)[number];

/** For each league total, whether every file on that side maps its column. */
export interface ImportCoverage {
  batting: Record<BattingTotalKey, boolean>;
  pitching: Record<PitchingTotalKey, boolean>;
}

function battingField(key: BattingTotalKey): string {
  return `bat_${key}`;
}

function pitchingField(key: PitchingTotalKey): string {
  return key === 'outs' ? 'pit_ip' : `pit_${key}`;
}

/**
 * A total is covered when every player-stats file on its side (batting or
 * pitching) maps its column. A total from only some files is partial, so it
 * isn't shown or compared; a blank cell in a mapped column is just a blank.
 */
export function importCoverage(
  files: ParsedImportFile[],
  mappings: Record<string, ColumnMapping>,
): ImportCoverage {
  const statFiles = files.filter((f) => f.category === 'player_stats');
  const fieldsOf = (file: ParsedImportFile) => new Set(Object.values(mappings[file.fileName] ?? {}));
  const battingFiles = statFiles.filter((f) => f.statKind === 'batting' || f.statKind === 'mixed').map(fieldsOf);
  const pitchingFiles = statFiles.filter((f) => f.statKind === 'pitching' || f.statKind === 'mixed').map(fieldsOf);
  const covered = (sideFiles: Set<string>[], field: string) =>
    sideFiles.length > 0 && sideFiles.every((fields) => fields.has(field));
  return {
    batting: Object.fromEntries(
      BATTING_TOTAL_KEYS.map((key) => [key, covered(battingFiles, battingField(key))]),
    ) as Record<BattingTotalKey, boolean>,
    pitching: Object.fromEntries(
      PITCHING_TOTAL_KEYS.map((key) => [key, covered(pitchingFiles, pitchingField(key))]),
    ) as Record<PitchingTotalKey, boolean>,
  };
}

/**
 * League-wide sums of the merged lines, batters' and pitchers' sides. A
 * metric is null when no line reported it (its column wasn't in the files or
 * wasn't mapped), which is different from a total of zero.
 */
export interface ImportTotals {
  players: number;
  batters: number;
  pitchers: number;
  batting: Record<BattingTotalKey, number | null>;
  pitching: Record<PitchingTotalKey, number | null>;
}

function addTo<K extends string>(totals: Record<K, number | null>, key: K, value: number | undefined): void {
  if (value === undefined) return;
  totals[key] = (totals[key] ?? 0) + value;
}

/**
 * @param coverage from the build: a total that not every file on its side
 *                 maps comes back null (partial), not as a misleading sum.
 */
export function summarizeImportTotals(lines: ImportedPlayerLine[], coverage?: ImportCoverage): ImportTotals {
  const totals: ImportTotals = {
    players: lines.length,
    batters: 0,
    pitchers: 0,
    batting: { ab: null, h: null, r: null, hr: null, bb: null, so: null },
    pitching: { outs: null, h: null, r: null, hr: null, bb: null, so: null, w: null, l: null },
  };
  for (const line of lines) {
    const b = line.batting;
    if (b) {
      totals.batters += 1;
      for (const key of BATTING_TOTAL_KEYS) addTo(totals.batting, key, b[key]);
    }
    const p = line.pitching;
    if (p) {
      totals.pitchers += 1;
      addTo(totals.pitching, 'outs', p.ipOuts);
      for (const key of PITCHING_TOTAL_KEYS) if (key !== 'outs') addTo(totals.pitching, key, p[key]);
    }
  }
  if (coverage) {
    for (const key of BATTING_TOTAL_KEYS) if (!coverage.batting[key]) totals.batting[key] = null;
    for (const key of PITCHING_TOTAL_KEYS) if (!coverage.pitching[key]) totals.pitching[key] = null;
  }
  return totals;
}

const BALANCE_TOLERANCE = 0.05;

/**
 * In a whole league's export every hit, run and walk a batter gets is one a
 * league pitcher allowed, and every win is someone's loss. A gap usually means
 * the pitching file is missing pitchers (or a team's stats were never entered),
 * so the imported pitching leaders and ERAs will be incomplete. Compares only
 * metrics both sides report, and is only meaningful when the files cover the
 * whole league.
 */
export function totalsBalanceWarnings(totals: ImportTotals): string[] {
  const warnings: string[] = [];
  const pairs: [string, number | null, number | null][] = [
    ['hits', totals.batting.h, totals.pitching.h],
    ['runs', totals.batting.r, totals.pitching.r],
    ['walks', totals.batting.bb, totals.pitching.bb],
    ['strikeouts', totals.batting.so, totals.pitching.so],
  ];
  for (const [label, batters, pitchers] of pairs) {
    if (batters === null || pitchers === null) continue;
    const larger = Math.max(batters, pitchers);
    if (larger > 0 && Math.abs(batters - pitchers) / larger > BALANCE_TOLERANCE) {
      warnings.push(`Batters have ${batters} ${label} but pitchers allowed ${pitchers}.`);
    }
  }
  const { w, l } = totals.pitching;
  if (w !== null && l !== null && w !== l) {
    warnings.push(`Pitchers have ${w} wins but ${l} losses.`);
  }
  return warnings;
}

const SEASON_WORDS: Record<string, string> = {
  spring: 'Spring',
  summer: 'Summer',
  fall: 'Fall',
  autumn: 'Fall',
  winter: 'Winter',
};

/**
 * A starting season for the form from file names like
 * "MSBL_Summer_2009_Batting_Stats.csv" → { 2009, "Summer 2009" }.
 */
export function guessSeasonFromFileNames(names: string[]): {
  seasonYear: number | null;
  seasonLabel: string | null;
} {
  for (const name of names) {
    const tokens = name.toLowerCase().split(/[^a-z0-9]+/);
    const year = tokens.find((t) => /^(19|20)\d{2}$/.test(t));
    if (!year) continue;
    const word = tokens.find((t) => t in SEASON_WORDS);
    return {
      seasonYear: Number(year),
      seasonLabel: word ? `${SEASON_WORDS[word]} ${year}` : null,
    };
  }
  return { seasonYear: null, seasonLabel: null };
}

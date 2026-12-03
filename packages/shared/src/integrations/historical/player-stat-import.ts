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
import { normalizePersonName, sourceTeamKey } from './player-matching';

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
  /** The source marked the team with an asterisk on at least one row. */
  marked: boolean;
}

export interface HistoricalImportBuild {
  playerLines: ImportedPlayerLine[];
  teamLines: ImportedTeamLine[];
  sourceTeams: SourceTeamSummary[];
  issues: ImportIssue[];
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
  const name = normalizePersonName(row.playerName);
  return row.sourceTeam ? `syn:${name}@${sourceTeamKey(row.sourceTeam)}` : `syn:${name}`;
}

const AVG_TOLERANCE = 0.0015;
const WHIP_TOLERANCE = 0.011;

function n(value: number | undefined): number {
  return value ?? 0;
}

/** Arithmetic checks on one normalized row; each message names what is off. */
export function checkPlayerStatRow(row: NormalizedPlayerGameStatRow): string[] {
  const problems: string[] = [];
  const b = row.batting;
  if (b) {
    if (n(b.h) > n(b.ab)) problems.push(`more hits (${n(b.h)}) than at-bats (${n(b.ab)})`);
    const extraBaseHits = n(b['2b']) + n(b['3b']) + n(b.hr);
    if (extraBaseHits > n(b.h)) {
      problems.push(`more extra-base hits (${extraBaseHits}) than hits (${n(b.h)})`);
    }
    if (b.pa !== undefined && n(b.ab) > b.pa) {
      problems.push(`more at-bats (${n(b.ab)}) than plate appearances (${b.pa})`);
    }
    const avg = row.published?.avg;
    if (avg !== undefined && n(b.ab) > 0) {
      const computed = n(b.h) / n(b.ab);
      if (Math.abs(computed - avg) > AVG_TOLERANCE) {
        problems.push(`the file's AVG ${avg.toFixed(3)} doesn't match H/AB ${computed.toFixed(3)}`);
      }
    }
  }
  const p = row.pitching;
  if (p) {
    if (n(p.er) > n(p.r)) problems.push(`more earned runs (${n(p.er)}) than runs (${n(p.r)})`);
    const whip = row.published?.whip;
    if (whip !== undefined && n(p.ipOuts) > 0) {
      const computed = (n(p.h) + n(p.bb)) / (n(p.ipOuts) / 3);
      if (Math.abs(computed - whip) > WHIP_TOLERANCE) {
        problems.push(`the file's WHIP ${whip.toFixed(2)} doesn't match (H+BB)/IP ${computed.toFixed(2)}`);
      }
    }
  }
  return problems;
}

function grainKey(row: { externalGameId: string | null; gameDate: string | null }): string {
  return row.externalGameId ?? row.gameDate ?? 'season';
}

/** A line number from a parsed row index (the header is line 1). */
function lineOf(index: number): number {
  return index + 2;
}

function mergeInto(
  line: ImportedPlayerLine,
  row: NormalizedPlayerGameStatRow,
  fileName: string,
  index: number,
  issues: ImportIssue[],
): void {
  const duplicate = (what: string) =>
    issues.push({
      fileName,
      line: lineOf(index),
      playerName: row.playerName,
      severity: 'warning',
      message: `${row.playerName} has a second ${what} line${row.sourceTeam ? ` for ${row.sourceTeam}` : ''}; only the first is imported.`,
    });

  if (row.batting) {
    if (line.batting) duplicate('batting');
    else line.batting = row.batting;
  }
  if (row.pitching) {
    if (line.pitching) duplicate('pitching');
    else line.pitching = row.pitching;
  }
  if (row.fielding && !line.fielding) line.fielding = row.fielding;
  if (line.jerseyNumber === null) line.jerseyNumber = row.jerseyNumber;
  if (!line.sourceFiles.includes(fileName)) line.sourceFiles.push(fileName);
  // Games played comes from a G/GP column, a batting line's first; a pitcher
  // with no batting line falls back to games pitched (in buildHistoricalImport).
  if (row.gamesPlayed !== null && (row.batting || line.gamesPlayed === 0)) {
    line.gamesPlayed = row.gamesPlayed;
  }
}

function newLine(row: NormalizedPlayerGameStatRow, externalPlayerId: string): ImportedPlayerLine {
  return {
    externalPlayerId,
    playerName: row.playerName,
    firstName: row.firstName,
    lastName: row.lastName,
    jerseyNumber: row.jerseyNumber,
    sourceTeam: row.sourceTeam,
    seasonYear: row.seasonYear,
    seasonLabel: row.seasonLabel,
    externalGameId: row.externalGameId,
    gameDate: row.gameDate,
    opponentLabel: row.opponentLabel,
    isSeasonSummary: row.isSeasonSummary,
    gamesPlayed: 0,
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
    team = { key, name: name ?? '', players: 0, teamRows: 0, marked: false };
    teams.set(key, team);
  }
  if (marked) team.marked = true;
  return team;
}

/**
 * Normalize, check and merge the player and team stat files.
 *
 * @param files    the parsed files to import (other categories are ignored)
 * @param mappings each file's confirmed mapping, keyed by file name
 */
export function buildHistoricalImport(
  adapter: HistoricalImportAdapter,
  files: ParsedImportFile[],
  mappings: Record<string, ColumnMapping>,
  season: HistoricalSeasonContext,
): HistoricalImportBuild {
  const issues: ImportIssue[] = [];
  const lines = new Map<string, ImportedPlayerLine>();
  const teamLines: ImportedTeamLine[] = [];
  const teams = new Map<string, SourceTeamSummary>();

  for (const file of files) {
    const mapping = mappings[file.fileName] ?? {};

    if (file.category === 'player_stats') {
      file.rows.forEach((raw, index) => {
        const row = adapter.normalizePlayerStat(raw, mapping, season);
        if (!row) {
          issues.push({
            fileName: file.fileName,
            line: lineOf(index),
            playerName: null,
            severity: 'note',
            message: 'Row has no player name and was left out.',
          });
          return;
        }
        for (const problem of checkPlayerStatRow(row)) {
          issues.push({
            fileName: file.fileName,
            line: lineOf(index),
            playerName: row.playerName,
            severity: 'warning',
            message: `${row.playerName}: ${problem}.`,
          });
        }
        if (row.nameNote) {
          issues.push({
            fileName: file.fileName,
            line: lineOf(index),
            playerName: row.playerName,
            severity: 'note',
            message: `${row.playerName} is listed with "(${row.nameNote})"; the note is left off the name.`,
          });
        }
        addSourceTeam(teams, row.sourceTeam, row.sourceTeamMarked);

        const externalPlayerId = playerExternalId(row);
        const key = `${externalPlayerId}|${grainKey(row)}`;
        let line = lines.get(key);
        if (!line) {
          line = newLine(row, externalPlayerId);
          lines.set(key, line);
        }
        mergeInto(line, row, file.fileName, index, issues);
      });
    }

    if (file.category === 'team_stats') {
      file.rows.forEach((raw, index) => {
        const row = adapter.normalizeTeamStat(raw, mapping, season);
        if (!row) {
          issues.push({
            fileName: file.fileName,
            line: lineOf(index),
            playerName: null,
            severity: 'note',
            message: 'Row has no team name and was left out.',
          });
          return;
        }
        addSourceTeam(teams, row.teamName, false).teamRows += 1;
        teamLines.push({ ...row, sourceFile: file.fileName });
      });
    }
  }

  const playerLines = Array.from(lines.values());
  for (const line of playerLines) {
    if (line.gamesPlayed === 0) line.gamesPlayed = line.pitching?.g ?? 1;
    addSourceTeam(teams, line.sourceTeam, false).players += 1;
  }

  const sourceTeams = Array.from(teams.values()).sort((a, b) => a.name.localeCompare(b.name));
  return { playerLines, teamLines, sourceTeams, issues };
}

/** League-wide sums of the merged lines, batters' and pitchers' sides. */
export interface ImportTotals {
  players: number;
  batters: number;
  pitchers: number;
  batting: { ab: number; h: number; r: number; hr: number; bb: number; so: number };
  pitching: { outs: number; h: number; r: number; hr: number; bb: number; so: number; w: number; l: number };
}

export function summarizeImportTotals(lines: ImportedPlayerLine[]): ImportTotals {
  const totals: ImportTotals = {
    players: lines.length,
    batters: 0,
    pitchers: 0,
    batting: { ab: 0, h: 0, r: 0, hr: 0, bb: 0, so: 0 },
    pitching: { outs: 0, h: 0, r: 0, hr: 0, bb: 0, so: 0, w: 0, l: 0 },
  };
  for (const line of lines) {
    const b = line.batting;
    if (b) {
      totals.batters += 1;
      totals.batting.ab += n(b.ab);
      totals.batting.h += n(b.h);
      totals.batting.r += n(b.r);
      totals.batting.hr += n(b.hr);
      totals.batting.bb += n(b.bb);
      totals.batting.so += n(b.so);
    }
    const p = line.pitching;
    if (p) {
      totals.pitchers += 1;
      totals.pitching.outs += n(p.ipOuts);
      totals.pitching.h += n(p.h);
      totals.pitching.r += n(p.r);
      totals.pitching.hr += n(p.hr);
      totals.pitching.bb += n(p.bb);
      totals.pitching.so += n(p.so);
      totals.pitching.w += n(p.w);
      totals.pitching.l += n(p.l);
    }
  }
  return totals;
}

const BALANCE_TOLERANCE = 0.05;

/**
 * In a whole league's export every hit, run and walk a batter gets is one a
 * league pitcher allowed, and every win is someone's loss. A gap usually means
 * the pitching file is missing pitchers (or a team's stats were never entered),
 * so the imported pitching leaders and ERAs will be incomplete. Only
 * meaningful when the files cover the whole league; says nothing otherwise.
 */
export function totalsBalanceWarnings(totals: ImportTotals): string[] {
  if (totals.batters === 0 || totals.pitchers === 0) return [];
  const warnings: string[] = [];
  const pairs: [string, number, number][] = [
    ['hits', totals.batting.h, totals.pitching.h],
    ['runs', totals.batting.r, totals.pitching.r],
    ['walks', totals.batting.bb, totals.pitching.bb],
    ['strikeouts', totals.batting.so, totals.pitching.so],
  ];
  for (const [label, batters, pitchers] of pairs) {
    const larger = Math.max(batters, pitchers);
    if (larger > 0 && Math.abs(batters - pitchers) / larger > BALANCE_TOLERANCE) {
      warnings.push(`Batters have ${batters} ${label} but pitchers allowed ${pitchers}.`);
    }
  }
  if (totals.pitching.w !== totals.pitching.l) {
    warnings.push(`Pitchers have ${totals.pitching.w} wins but ${totals.pitching.l} losses.`);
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

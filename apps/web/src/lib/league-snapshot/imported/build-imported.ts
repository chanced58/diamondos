import {
  battingStatsFromCounts,
  fieldingStatsFromCounts,
  pitchingStatsFromCounts,
  type BattingCounts,
  type BattingStats,
  type FieldingCounts,
  type FieldingStats,
  type PitchingCounts,
  type PitchingStats,
  type TeamRecord,
} from '@baseball/shared';
import {
  combinePlayerStats,
  standingRow,
  teamStatRow,
  type PlayerSnapshotRow,
  type PlayerTeamInfo,
  sumWhenKnown,
  type SnapshotCounts,
} from '../aggregate';
import type { LeagueSeasonSnapshot } from '../write';

/** The team an imported line belongs to: an app team or a historical (opponent) team. */
export type ImportedSubject = { teamId: string } | { opponentTeamId: string };

/** One imported player row (a game or a season summary), its counts split by kind. */
export interface ImportedPlayerLine {
  batchId: string;
  committedAt: string;
  playerId: string | null;
  subject: ImportedSubject;
  playerName: string;
  gameDate: string | null;
  /**
   * The game a per-game row is for: the source's game id, else its date and
   * opponent (one batch may hold two games with the same key; both count);
   * null for a season line.
   */
  gameKey: string | null;
  isSeasonSummary: boolean;
  gamesPlayed: number;
  /** Null when the row has no batting columns (likewise pitching and fielding). */
  batting: BattingCounts | null;
  pitching: PitchingCounts | null;
  fielding: FieldingCounts | null;
}

/** One imported team record (a game or a season summary). */
export interface ImportedTeamLine {
  batchId: string;
  committedAt: string;
  subject: ImportedSubject;
  gameKey: string | null;
  isSeasonSummary: boolean;
  wins: number;
  losses: number;
  ties: number;
  runsFor: number;
  runsAgainst: number;
}

/** One imported game score (`historical_games`), its sides mapped to teams. */
export interface ImportedGame {
  batchId: string;
  committedAt: string;
  externalGameId: string | null;
  gameDate: string | null;
  gameTime: string | null;
  isPlayoff: boolean;
  outcome: 'home' | 'away' | 'tie';
  home: ImportedSubject;
  away: ImportedSubject;
  /** Null for a forfeit or a result-only game. */
  homeRuns: number | null;
  awayRuns: number | null;
}

export interface BuildImportedInput {
  leagueId: string;
  season: string;
  statInnings: number;
  players: ImportedPlayerLine[];
  teams: ImportedTeamLine[];
  /** The season's imported game scores; a team with no imported team record gets its record from them. */
  games?: ImportedGame[];
  /** By team or historical team id. */
  teamInfo: Map<string, { name: string; divisionId: string | null }>;
  /** By player id; a player missing here is named from the imported name. */
  playerInfo: Map<string, { firstName: string; lastName: string; optOut: boolean }>;
  /**
   * The season's player combines, duplicate id → kept id (`mergeMapForSeason`);
   * absent = none. Rows that count are still chosen per original record.
   */
  mergeMap?: ReadonlyMap<string, string>;
}

type Kind = 'batting' | 'pitching' | 'fielding';
const KINDS: Kind[] = ['batting', 'pitching', 'fielding'];

function subjectId(subject: ImportedSubject): string {
  return 'teamId' in subject ? subject.teamId : subject.opponentTeamId;
}

function isOpponent(subject: ImportedSubject): boolean {
  return !('teamId' in subject);
}

interface BatchedRow {
  batchId: string;
  committedAt: string;
  gameKey: string | null;
  isSeasonSummary: boolean;
}

/**
 * The rows that count, per key (a player's or team's lines of one kind). A
 * season line beats game rows, whatever order they were imported in: the
 * newest batch's season lines count and every game row is left out, so a
 * season imported as totals plus game logs isn't counted twice, and a later
 * batch of a few games doesn't shrink it. With no season line, the batches'
 * game rows add up, one copy of each game (the newest): a season imported in
 * parts keeps every part, and a game imported twice counts once. Game rows
 * with no game id or date can't be matched across batches, so only the
 * newest batch's count.
 */
function rowsThatCount<T extends BatchedRow>(rows: T[], keyOf: (row: T) => string): T[] {
  const groups = new Map<string, T[]>();
  for (const row of rows) groups.set(keyOf(row), [...(groups.get(keyOf(row)) ?? []), row]);

  const newestOf = (group: T[]) => group.reduce((a, b) => (b.committedAt > a.committedAt ? b : a));
  const kept: T[] = [];
  for (const group of groups.values()) {
    const seasonLines = group.filter((row) => row.isSeasonSummary);
    if (seasonLines.length > 0) {
      const newest = newestOf(seasonLines);
      kept.push(...seasonLines.filter((row) => row.batchId === newest.batchId));
      continue;
    }
    const newest = newestOf(group);
    // Per game, the newest batch that has it counts, with every row it has
    // for that game: two games on one date with no game id share a key, and
    // inside one batch they are still two games.
    const gameBatch = new Map<string, T>();
    for (const row of group) {
      if (row.gameKey === null) continue;
      const current = gameBatch.get(row.gameKey);
      if (!current || row.committedAt > current.committedAt) gameBatch.set(row.gameKey, row);
    }
    kept.push(
      ...group.filter((row) =>
        row.gameKey === null ? row.batchId === newest.batchId : gameBatch.get(row.gameKey)?.batchId === row.batchId,
      ),
    );
  }
  return kept;
}

/**
 * Which game a score is, as the History page matches games across imports
 * (`oneCopyPerGame`): its day, start and two teams, else its game id; null
 * when it has neither, so only the newest import's undated games count.
 */
function gameScoreKey(game: ImportedGame): string | null {
  if (game.gameDate) {
    const teams = [subjectId(game.home), subjectId(game.away)].sort().join('|');
    return `score-day:${game.gameDate}|${game.gameTime ?? ''}|${teams}`;
  }
  return game.externalGameId ? `score-id:${game.externalGameId}` : null;
}

/**
 * A regular-season game score as one team line per side, counted as the
 * History page's standings count it: playoff games never count, and a
 * forfeit or a game without both runs counts in the record, not the runs.
 */
/**
 * The newest import's copy of each game, every copy it holds (a doubleheader
 * in one file stays two games), so a newer import that re-marks a game as a
 * playoff game takes it out of the regular season. Games with no key can't be
 * matched across imports; `rowsThatCount` keeps the newest import's.
 */
function newestGameCopies(games: ImportedGame[]): ImportedGame[] {
  const newest = new Map<string, ImportedGame>();
  for (const game of games) {
    const key = gameScoreKey(game);
    if (key === null) continue;
    const current = newest.get(key);
    const isNewer =
      !current ||
      game.committedAt > current.committedAt ||
      (game.committedAt === current.committedAt && game.batchId > current.batchId);
    if (isNewer) newest.set(key, game);
  }
  return games.filter((game) => {
    const key = gameScoreKey(game);
    return key === null || newest.get(key)?.batchId === game.batchId;
  });
}

function gameScoreLines(games: ImportedGame[]): ImportedTeamLine[] {
  const lines: ImportedTeamLine[] = [];
  for (const game of newestGameCopies(games)) {
    if (game.isPlayoff) continue;
    const gameKey = gameScoreKey(game);
    const scored = game.homeRuns !== null && game.awayRuns !== null;
    const side = (subject: ImportedSubject, isHome: boolean): ImportedTeamLine => {
      const won = game.outcome === (isHome ? 'home' : 'away');
      const tied = game.outcome === 'tie';
      return {
        batchId: game.batchId,
        committedAt: game.committedAt,
        subject,
        gameKey,
        isSeasonSummary: false,
        wins: won ? 1 : 0,
        losses: !won && !tied ? 1 : 0,
        ties: tied ? 1 : 0,
        runsFor: scored ? ((isHome ? game.homeRuns : game.awayRuns) as number) : 0,
        runsAgainst: scored ? ((isHome ? game.awayRuns : game.homeRuns) as number) : 0,
      };
    };
    lines.push(side(game.home, true), side(game.away, false));
  }
  return lines;
}

/**
 * The team lines a season's records are built from: every imported team
 * record, plus the game scores of teams that have none, so a season imported
 * as game scores alone still has standings, team runs and leaderboard
 * qualifiers. A team's imported record wins over its game scores, which could
 * hold the same games under other keys.
 */
function recordLines(teams: ImportedTeamLine[], games: ImportedGame[]): ImportedTeamLine[] {
  const withRecord = new Set(teams.map((row) => subjectId(row.subject)));
  return [...teams, ...gameScoreLines(games).filter((row) => !withRecord.has(subjectId(row.subject)))];
}

/** "Grace B. Hopper" → first "Grace B.", last "Hopper". */
function splitName(name: string): { firstName: string; lastName: string } {
  const trimmed = name.trim();
  const space = trimmed.lastIndexOf(' ');
  return space < 0 ? { firstName: '', lastName: trimmed } : { firstName: trimmed.slice(0, space), lastName: trimmed.slice(space + 1) };
}

interface PlayerTeamLines {
  playerId: string;
  subject: ImportedSubject;
  playerName: string;
  lastGameDate: string | null;
  lines: Record<Kind, ImportedPlayerLine[]>;
}

function statsFor(group: PlayerTeamLines[], statInnings: number) {
  const pick = <K extends Kind>(kind: K) => group.flatMap((g) => g.lines[kind]);
  const games = (rows: ImportedPlayerLine[]) => rows.reduce((sum, row) => sum + row.gamesPlayed, 0);
  const { playerId, playerName } = group[0];
  const batting = pick('batting');
  const pitching = pick('pitching');
  const fielding = pick('fielding');
  return {
    batting: batting.length
      ? battingStatsFromCounts(playerId, playerName, games(batting), batting.map((row) => row.batting as BattingCounts))
      : null,
    pitching: pitching.length
      ? pitchingStatsFromCounts(playerId, playerName, games(pitching), pitching.map((row) => row.pitching as PitchingCounts), statInnings)
      : null,
    fielding: fielding.length
      ? fieldingStatsFromCounts(playerId, playerName, games(fielding), fielding.map((row) => row.fielding as FieldingCounts))
      : null,
  };
}

/** A count summed over the lines, or undefined when any line lacks it (a partial sum is never written). */
function sumWhenAll<T>(rows: T[], value: (row: T) => number | undefined): number | undefined {
  let total = 0;
  for (const row of rows) {
    const v = value(row);
    if (v === undefined || v === null) return undefined;
    total += v;
  }
  return total;
}

const BATTING_COUNT_SOURCES = [
  ['atBats', 'ab'], ['strikeoutsB', 'so'], ['hitByPitch', 'hbp'], ['sacrificeFlies', 'sf'], ['sacrificeHits', 'sh'],
  ['stolenBases', 'sb'],
] as const satisfies readonly (readonly [keyof SnapshotCounts, keyof BattingCounts])[];

const PITCHING_COUNT_SOURCES = [
  ['gamesStarted', 'gs'], ['wins', 'w'], ['losses', 'l'], ['saves', 'sv'], ['hitsAllowed', 'h'], ['runsAllowed', 'r'],
  ['earnedRunsAllowed', 'er'], ['walksAllowed', 'bb'], ['homeRunsAllowed', 'hr'], ['pitchingStrikeouts', 'so'],
  ['inningsPitchedOuts', 'ipOuts'],
] as const satisfies readonly (readonly [keyof SnapshotCounts, keyof PitchingCounts])[];

/**
 * The player page's count keys from imported lines: each written only when
 * every line of its kind has the source column. Games come from the lines'
 * games played (pitching: `g` when every pitching line has it).
 */
export function importedCounts(lines: { batting: ImportedPlayerLine[]; pitching: ImportedPlayerLine[] }): SnapshotCounts {
  const counts: SnapshotCounts = {};
  const { batting, pitching } = lines;
  if (batting.length) {
    counts.battingGames = batting.reduce((sum, row) => sum + row.gamesPlayed, 0);
    for (const [key, source] of BATTING_COUNT_SOURCES) counts[key] = sumWhenAll(batting, (row) => row.batting?.[source]);
    // Extra-base hits only when every line has 2B, 3B and HR: a missing column reads 0 in the line itself.
    counts.extraBaseHits = sumWhenAll(batting, (row) =>
      sumWhenKnown([row.batting?.['2b'], row.batting?.['3b'], row.batting?.hr]),
    );
  }
  if (pitching.length) {
    counts.pitchingGames =
      sumWhenAll(pitching, (row) => row.pitching?.g) ?? pitching.reduce((sum, row) => sum + row.gamesPlayed, 0);
    for (const [key, source] of PITCHING_COUNT_SOURCES) counts[key] = sumWhenAll(pitching, (row) => row.pitching?.[source]);
  }
  for (const key of Object.keys(counts) as (keyof SnapshotCounts)[]) {
    if (counts[key] === undefined) delete counts[key];
  }
  return counts;
}

/** The team a player's whole-season line shows under: their latest game's, else where they did the most. */
function latestTeam(groups: PlayerTeamLines[]): PlayerTeamLines {
  const activity = (g: PlayerTeamLines) =>
    g.lines.batting.reduce((s, r) => s + (r.batting?.pa ?? 0), 0) + g.lines.pitching.reduce((s, r) => s + (r.pitching?.ipOuts ?? 0), 0);
  return [...groups].sort((a, b) => {
    const byDate = (b.lastGameDate ?? '').localeCompare(a.lastGameDate ?? '');
    return byDate || activity(b) - activity(a);
  })[0];
}

/**
 * One imported season of a league as snapshot rows: player lines (one per
 * team and one for the whole season), standings from the imported team
 * records (else the team's regular-season game scores), team stats from the
 * players' lines, and no spotlights. Pure.
 */
export function buildImportedSeasonSnapshot(input: BuildImportedInput): LeagueSeasonSnapshot {
  const { leagueId, season, statInnings } = input;

  // The rows that count per player, team and kind (`rowsThatCount`).
  const withPlayer = input.players.filter((row): row is ImportedPlayerLine & { playerId: string } => row.playerId !== null);
  const kept = new Map<Kind, ImportedPlayerLine[]>();
  for (const kind of KINDS) {
    const rows = withPlayer.filter((row) => row[kind] !== null);
    kept.set(kind, rowsThatCount(rows, (row) => `${row.playerId}|${subjectId(row.subject)}`));
  }

  // Group by player and team, a combined duplicate's rows under the kept player.
  const groups = new Map<string, PlayerTeamLines>();
  for (const kind of KINDS) {
    for (const row of kept.get(kind) ?? []) {
      const playerId = input.mergeMap?.get(row.playerId as string) ?? (row.playerId as string);
      const key = `${playerId}|${subjectId(row.subject)}`;
      let group = groups.get(key);
      if (!group) {
        group = {
          playerId,
          subject: row.subject,
          playerName: row.playerName,
          lastGameDate: null,
          lines: { batting: [], pitching: [], fielding: [] },
        };
        groups.set(key, group);
      }
      group.lines[kind].push(row);
      if (row.gameDate && (!group.lastGameDate || row.gameDate > group.lastGameDate)) group.lastGameDate = row.gameDate;
    }
  }

  const playerTeamInfo = (group: PlayerTeamLines): PlayerTeamInfo => {
    const id = subjectId(group.subject);
    const known = input.playerInfo.get(group.playerId);
    const name = known ?? { ...splitName(group.playerName), optOut: false };
    return {
      teamId: id,
      teamName: input.teamInfo.get(id)?.name ?? 'Team',
      firstName: name.firstName,
      lastName: name.lastName,
      optOut: name.optOut,
      isOpponentTeam: isOpponent(group.subject),
    };
  };

  const rowsFor = (scope: 'season' | 'team', group: PlayerTeamLines[], teamGroup: PlayerTeamLines): PlayerSnapshotRow[] => {
    const stats = statsFor(group, statInnings);
    const id = teamGroup.playerId;
    return combinePlayerStats({
      batting: stats.batting ? new Map<string, Partial<BattingStats>>([[id, stats.batting]]) : new Map(),
      pitching: stats.pitching ? new Map<string, Partial<PitchingStats>>([[id, stats.pitching]]) : new Map(),
      fielding: stats.fielding ? new Map<string, Partial<FieldingStats>>([[id, stats.fielding]]) : new Map(),
      teamOf: new Map([[id, playerTeamInfo(teamGroup)]]),
      leagueId,
      season,
      scope,
      counts: new Map([
        [id, importedCounts({ batting: group.flatMap((g) => g.lines.batting), pitching: group.flatMap((g) => g.lines.pitching) })],
      ]),
    });
  };

  const players: PlayerSnapshotRow[] = [];
  const byPlayer = new Map<string, PlayerTeamLines[]>();
  for (const group of groups.values()) {
    players.push(...rowsFor('team', [group], group));
    byPlayer.set(group.playerId, [...(byPlayer.get(group.playerId) ?? []), group]);
  }
  for (const playerGroups of byPlayer.values()) {
    players.push(...rowsFor('season', playerGroups, latestTeam(playerGroups)));
  }

  // Team records: the rows that count per team (`rowsThatCount`), summed.
  const records = new Map<string, { subject: ImportedSubject; record: TeamRecord }>();
  for (const row of rowsThatCount(recordLines(input.teams, input.games ?? []), (r) => subjectId(r.subject))) {
    const id = subjectId(row.subject);
    const entry = records.get(id) ?? {
      subject: row.subject,
      record: { wins: 0, losses: 0, ties: 0, runsFor: 0, runsAgainst: 0, winPct: 0 },
    };
    entry.record.wins += row.wins;
    entry.record.losses += row.losses;
    entry.record.ties += row.ties;
    entry.record.runsFor += row.runsFor;
    entry.record.runsAgainst += row.runsAgainst;
    records.set(id, entry);
  }
  for (const { record } of records.values()) {
    const total = record.wins + record.losses + record.ties;
    record.winPct = total === 0 ? 0 : Number((record.wins / total).toFixed(4));
  }

  const standings = [...records.entries()].map(([id, { subject, record }]) =>
    standingRow({
      leagueId,
      season,
      teamId: isOpponent(subject) ? null : id,
      opponentTeamId: isOpponent(subject) ? id : null,
      divisionId: input.teamInfo.get(id)?.divisionId ?? null,
      teamName: input.teamInfo.get(id)?.name ?? 'Team',
      record,
    }),
  );

  // Team stats for every team with player lines.
  const teamGroups = new Map<string, PlayerTeamLines[]>();
  for (const group of groups.values()) {
    const id = subjectId(group.subject);
    teamGroups.set(id, [...(teamGroups.get(id) ?? []), group]);
  }
  const teamStats = [...teamGroups.entries()].map(([id, teamPlayers]) => {
    const lines = teamPlayers.map((group) => statsFor([group], statInnings));
    return teamStatRow({
      leagueId,
      season,
      teamId: id,
      teamName: input.teamInfo.get(id)?.name ?? 'Team',
      record: records.get(id)?.record ?? { wins: 0, losses: 0, ties: 0, runsFor: 0, runsAgainst: 0, winPct: 0 },
      batting: lines.flatMap((l) => (l.batting ? [l.batting] : [])),
      pitching: lines.flatMap((l) => (l.pitching ? [l.pitching] : [])),
      statInnings,
      isOpponentTeam: isOpponent(teamPlayers[0].subject),
    });
  });

  return { players, standings, teamStats, spotlights: [] };
}

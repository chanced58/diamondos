import { perGameRate, selectSpotlights, type BattingStats, type PitchingStats, type FieldingStats, type TeamRecord } from '@baseball/shared';

/**
 * `season`: a player's whole-season line across the league (leaderboards, the
 * league stats page). `team`: their line for one team (team pages); a traded
 * player has one per team.
 */
export type SnapshotScope = 'season' | 'team';

/** `live`: rebuilt from games. `import`: rebuilt from the league's imported history. */
export type SnapshotSource = 'live' | 'import';

export interface PlayerTeamInfo {
  /** The team's id, or a historical (opponent) team's when `isOpponentTeam`. */
  teamId: string;
  teamName: string;
  firstName: string;
  lastName: string;
  optOut: boolean;
  /** An imported line for a historical team: written under `opponent_team_id`. */
  isOpponentTeam?: boolean;
}

/**
 * Counting stats on a player's line beyond the leaderboard fields, for the
 * player page and the league home leaders. A key a source doesn't record is
 * left out, never written as 0. `extraBaseHits`, `pitchingStrikeouts` and
 * `inningsPitchedOuts` repeat fields the line always carries (zero-filled), so
 * the XBH, K/BB and IP leaders can tell a known total from a partial one.
 */
export const SNAPSHOT_COUNT_KEYS = [
  'battingGames', 'atBats', 'strikeoutsB', 'hitByPitch', 'sacrificeFlies', 'sacrificeHits', 'stolenBases',
  'extraBaseHits',
  'pitchingGames', 'gamesStarted', 'wins', 'losses', 'saves', 'hitsAllowed', 'runsAllowed', 'earnedRunsAllowed',
  'walksAllowed', 'homeRunsAllowed', 'pitchingStrikeouts', 'inningsPitchedOuts',
] as const;
export type SnapshotCountKey = (typeof SNAPSHOT_COUNT_KEYS)[number];
export type SnapshotCounts = Partial<Record<SnapshotCountKey, number>>;

/** The count keys a batting and a pitching line carry (games scored in the app or hand-entered). */
function countsFromLines(b?: Partial<BattingStats>, p?: Partial<PitchingStats>): SnapshotCounts {
  const counts: SnapshotCounts = {};
  if (b) {
    counts.battingGames = b.gamesAppeared;
    counts.atBats = b.atBats;
    counts.strikeoutsB = b.strikeouts;
    counts.hitByPitch = b.hitByPitch;
    counts.sacrificeFlies = b.sacrificeFlies;
    counts.sacrificeHits = b.sacrificeHits;
    counts.stolenBases = b.stolenBases;
    counts.extraBaseHits = sumWhenKnown([b.doubles, b.triples, b.homeRuns]);
  }
  if (p) {
    counts.pitchingGames = p.gamesAppeared;
    counts.hitsAllowed = p.hitsAllowed;
    counts.runsAllowed = p.runsAllowed;
    counts.earnedRunsAllowed = p.earnedRunsAllowed;
    counts.walksAllowed = p.walksAllowed;
    counts.pitchingStrikeouts = p.strikeouts;
    counts.inningsPitchedOuts = p.inningsPitchedOuts;
  }
  return counts;
}

/** The sum, or undefined when any part is unknown. */
export function sumWhenKnown(parts: Array<number | undefined | null>): number | undefined {
  let total = 0;
  for (const part of parts) {
    if (part === undefined || part === null) return undefined;
    total += part;
  }
  return total;
}

function definedCounts(counts: SnapshotCounts): Record<string, number> {
  const out: Record<string, number> = {};
  for (const key of SNAPSHOT_COUNT_KEYS) {
    const value = counts[key];
    if (typeof value === 'number' && Number.isFinite(value)) out[key] = value;
  }
  return out;
}

export interface CombineInput {
  batting: ReadonlyMap<string, Partial<BattingStats>>;
  pitching: ReadonlyMap<string, Partial<PitchingStats>>;
  fielding: ReadonlyMap<string, Partial<FieldingStats>>;
  teamOf: Map<string, PlayerTeamInfo>;
  leagueId: string;
  season: string;
  /** Which snapshot the rows belong to; defaults to `season`. */
  scope?: SnapshotScope;
  /** Per player: the count keys to write instead of those derived from the lines (imports). */
  counts?: ReadonlyMap<string, SnapshotCounts>;
}

export interface PlayerSnapshotRow {
  league_id: string;
  season: string;
  scope: SnapshotScope;
  player_id: string;
  team_id: string | null;
  opponent_team_id?: string | null;
  team_name: string;
  first_name: string;
  last_name: string;
  public_opt_out: boolean;
  stats: Record<string, number>;
  plate_appearances: number;
  innings_pitched_outs: number;
}

/**
 * Merge per-player batting/pitching/fielding stat maps into snapshot rows.
 * Stat field keys match the `field` values in @baseball/shared STAT_CATALOG.
 * Players without team attribution (e.g. the legacy unknown-batter stub) are
 * skipped.
 */
export function combinePlayerStats(input: CombineInput): PlayerSnapshotRow[] {
  const ids = new Set<string>([
    ...input.batting.keys(),
    ...input.pitching.keys(),
    ...input.fielding.keys(),
  ]);
  const rows: PlayerSnapshotRow[] = [];
  for (const id of ids) {
    const info = input.teamOf.get(id);
    if (!info) continue;
    const b = input.batting.get(id);
    const p = input.pitching.get(id);
    const f = input.fielding.get(id);
    const stats: Record<string, number> = {
      // batting
      atBats: b?.atBats ?? 0,
      avg: b?.avg ?? 0,
      obp: b?.obp ?? 0,
      slg: b?.slg ?? 0,
      ops: b?.ops ?? 0,
      homeRuns: b?.homeRuns ?? 0,
      rbi: b?.rbi ?? 0,
      hits: b?.hits ?? 0,
      runs: b?.runs ?? 0,
      doubles: b?.doubles ?? 0,
      triples: b?.triples ?? 0,
      walks: b?.walks ?? 0,
      qabPct: b?.qabPct ?? 0,
      hardHitPct: b?.hardHitPct ?? 0,
      // pitching (strikeoutsP avoids collision with batting strikeouts)
      era: p?.era ?? 0,
      whip: p?.whip ?? 0,
      strikeoutsP: p?.strikeouts ?? 0,
      // fielding
      fieldingPct: f?.fieldingPct ?? 0,
      ...definedCounts(input.counts?.get(id) ?? countsFromLines(b, p)),
    };
    rows.push({
      league_id: input.leagueId,
      season: input.season,
      scope: input.scope ?? 'season',
      player_id: id,
      team_id: info.isOpponentTeam ? null : info.teamId,
      opponent_team_id: info.isOpponentTeam ? info.teamId : null,
      team_name: info.teamName,
      first_name: info.firstName,
      last_name: info.lastName,
      public_opt_out: info.optOut,
      stats,
      plate_appearances: b?.plateAppearances ?? 0,
      innings_pitched_outs: p?.inningsPitchedOuts ?? 0,
    });
  }
  return rows;
}

export interface StandingSnapshotRow {
  league_id: string;
  season: string;
  team_id: string | null;
  opponent_team_id: string | null;
  division_id: string | null;
  team_name: string;
  wins: number;
  losses: number;
  ties: number;
  runs_for: number;
  runs_against: number;
  win_pct: number;
  /** Current streak, "W3" / "L1" / "T1"; '' before the team's first game. */
  streak: string;
}

/** One standings row; exactly one of `teamId` (a platform team) and `opponentTeamId` is set. */
export function standingRow(input: {
  leagueId: string;
  season: string;
  teamId: string | null;
  opponentTeamId: string | null;
  divisionId: string | null;
  teamName: string;
  record: TeamRecord;
  /** The team's current streak (`formatCurrentStreak`); '' when it has none. */
  streak?: string;
}): StandingSnapshotRow {
  const { record } = input;
  return {
    league_id: input.leagueId,
    season: input.season,
    team_id: input.teamId,
    opponent_team_id: input.opponentTeamId,
    division_id: input.divisionId,
    team_name: input.teamName,
    wins: record.wins,
    losses: record.losses,
    ties: record.ties,
    runs_for: record.runsFor,
    runs_against: record.runsAgainst,
    win_pct: record.winPct,
    streak: input.streak ?? '',
  };
}

export interface TeamStatSnapshotRow {
  league_id: string;
  season: string;
  team_id: string | null;
  opponent_team_id?: string | null;
  team_name: string;
  stats: { teamAvg: number; teamEra: number; runsScored: number; runDiff: number };
}

/**
 * A team's stat row: team AVG (hits/AB) and team ERA (ER * statInnings / IP)
 * summed over every batting and pitching line credited to the team, with runs
 * from its standings record.
 */
export function teamStatRow(input: {
  leagueId: string;
  season: string;
  teamId: string;
  teamName: string;
  record: TeamRecord;
  batting: Iterable<Partial<BattingStats>>;
  pitching: Iterable<Partial<PitchingStats>>;
  /** Innings per game for team ERA: the league's `getStatInnings`. */
  statInnings: number;
  /** A historical (opponent) team's imported line: written under `opponent_team_id`. */
  isOpponentTeam?: boolean;
}): TeamStatSnapshotRow {
  let hits = 0;
  let atBats = 0;
  let earnedRuns = 0;
  let outs = 0;
  for (const line of input.batting) {
    hits += line.hits ?? 0;
    atBats += line.atBats ?? 0;
  }
  for (const line of input.pitching) {
    earnedRuns += line.earnedRunsAllowed ?? 0;
    outs += line.inningsPitchedOuts ?? 0;
  }
  return {
    league_id: input.leagueId,
    season: input.season,
    team_id: input.isOpponentTeam ? null : input.teamId,
    opponent_team_id: input.isOpponentTeam ? input.teamId : null,
    team_name: input.teamName,
    stats: {
      teamAvg: atBats > 0 ? Number((hits / atBats).toFixed(3)) : 0,
      teamEra: outs > 0 ? Number(perGameRate(earnedRuns, outs, input.statInnings).toFixed(2)) : 0,
      runsScored: input.record.runsFor,
      runDiff: input.record.runsFor - input.record.runsAgainst,
    },
  };
}

export interface SpotlightSnapshotRow {
  league_id: string;
  season: string;
  type: string;
  subject_id: string;
  subject_name: string;
  team_name: string | null;
  blurb: string;
  window_days: number;
}

/** Player of the week (from season-scope player rows) and hot team (best run differential). */
export function spotlightRows(
  players: readonly PlayerSnapshotRow[],
  teamStats: readonly TeamStatSnapshotRow[],
  leagueId: string,
  season: string,
): SpotlightSnapshotRow[] {
  const batterCandidates = players
    .filter((row) => !row.public_opt_out)
    .map((row) => ({
      id: row.player_id,
      name: `${row.first_name} ${row.last_name}`,
      teamName: row.team_name,
      score: (row.stats.ops ?? 0) * Math.min(row.plate_appearances, 50),
      qualifierValue: row.plate_appearances,
    }));
  // Spotlights come from live rows, whose teams are all app teams.
  const teamCandidates = teamStats.flatMap((team) => (team.team_id ? [team] : [])).map((team) => ({
    id: team.team_id as string,
    name: team.team_name,
    score: team.stats.runDiff,
    qualifierValue: 1,
  }));
  const spot = selectSpotlights({ batters: batterCandidates, teams: teamCandidates, minBatterQualifier: 5 });
  const rows: SpotlightSnapshotRow[] = [];
  if (spot.playerOfWeek) {
    rows.push({
      league_id: leagueId,
      season,
      type: 'player_of_week',
      subject_id: spot.playerOfWeek.id,
      subject_name: spot.playerOfWeek.name,
      team_name: spot.playerOfWeek.teamName ?? null,
      blurb: 'Top performer over the season',
      window_days: 7,
    });
  }
  if (spot.hotTeam) {
    rows.push({
      league_id: leagueId,
      season,
      type: 'hot_team',
      subject_id: spot.hotTeam.id,
      subject_name: spot.hotTeam.name,
      team_name: null,
      blurb: 'Best run differential',
      window_days: 7,
    });
  }
  return rows;
}

import type { StatDef } from '../constants/stat-catalog';

export interface LeaderRow {
  id: string; name: string; value: number; qualifierValue: number; teamName?: string; teamId?: string;
  /** PA for batting/special stats, IP outs for pitching stats; omitted for team rows (always eligible). */
  activity?: number;
  /** This row's own qualifying minimum; overrides the board-wide `minQualifier`. */
  qualifierMin?: number;
}
/** Fixed-locale collation so server (SSR) and browser order ties identically. */
const collator = new Intl.Collator('en');

export interface RankedLeaderRow extends LeaderRow { rank: number; }
export interface BuildOpts { minQualifier: number; limit: number; }

/**
 * Who qualifies for a rate-stat leaderboard (AVG/OBP, ERA/WHIP).
 *
 * Below the pro level a player must be in the top 40% of the league by plate
 * appearances (or innings pitched, in outs) per game their own team has played,
 * among everyone with any, and also reach a floor of 1 PA (or 1 out) per own-team
 * game. Rating per own-team game keeps a team that lost games to rainouts on equal
 * footing. The percentile follows each league's own playing time, which a fixed
 * per-game bar could not: amateur rosters rotate far more and NFHS pitch-count
 * limits cap how long any one arm throws. The floor keeps 1-3 PA samples off.
 *
 * Professional leagues keep the MLB qualified-player rule (3.1 PA and 1.0 IP per
 * team game) with no percentile. Either way the games are the player's own
 * team's, capped at the league's most. A league can replace the per-game amount
 * via `leader_config.qualifierOverrides`.
 */
export const LEADER_QUALIFIER_SHARE = 0.4;
export const FLOOR_PA_PER_GAME = 1;
export const FLOOR_IP_PER_GAME = 1 / 3;
export const PRO_PA_PER_GAME = 3.1;
export const PRO_IP_PER_GAME = 1.0;

export interface QualifierOverrides {
  paPerGame?: number;
  ipPerGame?: number;
}

/** A league's `level` (see leagues.level) counts as professional when 'pro'. */
export function isProfessionalLevel(level?: string | null): boolean {
  return level === 'pro';
}

/**
 * The activity a player needs to be in the top `share` of everyone with any:
 * the value at position ceil(share × n), sorted highest first. Everyone tied
 * with it qualifies. 0 when nobody has any.
 */
export function percentileCutoff(activities: number[], share: number = LEADER_QUALIFIER_SHARE): number {
  const active = activities.filter((a) => a > 0).sort((a, b) => b - a);
  if (active.length === 0) return 0;
  return active[Math.ceil(share * active.length) - 1];
}

/** A league's qualifying rule for one season, before each player's own team games. */
export interface QualifierRule {
  /** Percentile cutoffs as PA and IP outs per own-team game; 0 for pro leagues. */
  paCutoffPerGame: number;
  ipOutsCutoffPerGame: number;
  /** The floor (below pro) or the MLB rate (pro), per own-team game. */
  paPerGame: number;
  ipPerGame: number;
  /** The most games any team has played; caps a player's own-team games. */
  leagueGames: number;
}

/**
 * `players` is every player row with their own team's games played (`teamGames`,
 * undefined when unknown); each is rated over those games, capped at `leagueGames`.
 */
export function leaderQualifierRule(input: {
  leagueGames: number;
  players: Array<{ pa: number; ipOuts: number; teamGames?: number }>;
  overrides?: QualifierOverrides;
  level?: string | null;
}): QualifierRule {
  const { leagueGames, players, overrides = {}, level } = input;
  const pro = isProfessionalLevel(level);
  const perGame = (count: number, teamGames: number | undefined): number => {
    const games = ownGames(leagueGames, teamGames);
    return games > 0 ? count / games : 0;
  };
  return {
    paCutoffPerGame: pro ? 0 : percentileCutoff(players.map((p) => perGame(p.pa, p.teamGames))),
    ipOutsCutoffPerGame: pro ? 0 : percentileCutoff(players.map((p) => perGame(p.ipOuts, p.teamGames))),
    paPerGame: overrides.paPerGame ?? (pro ? PRO_PA_PER_GAME : FLOOR_PA_PER_GAME),
    ipPerGame: overrides.ipPerGame ?? (pro ? PRO_IP_PER_GAME : FLOOR_IP_PER_GAME),
    leagueGames,
  };
}

/**
 * One player's minimum PA and IP outs: the higher of the percentile cutoff rate and
 * the per-game amount, times their own team's games (the league's when unknown,
 * never more than the league's).
 */
export function playerQualifierMinimums(
  rule: QualifierRule,
  teamGames: number | undefined,
): { paMin: number; ipOutsMin: number } {
  const games = ownGames(rule.leagueGames, teamGames);
  return {
    paMin: trimFloat(Math.max(rule.paCutoffPerGame, rule.paPerGame) * games),
    ipOutsMin: trimFloat(Math.max(rule.ipOutsCutoffPerGame, rule.ipPerGame * 3) * games),
  };
}

/**
 * A team's own games played, never more than the league's. Unknown or zero reads as
 * the league's: a player can carry a season's PA onto a team that hasn't played yet
 * (snapshot lines sit under the current team), and a zero would drop both their rate
 * and their minimum to nothing.
 */
function ownGames(leagueGames: number, teamGames: number | undefined): number {
  if (teamGames === undefined || teamGames <= 0) return leagueGames;
  return Math.min(teamGames, leagueGames);
}

/** Drop binary floating-point noise (⅓ × 3 × 7 = 6.999…), so a whole-number bar stays whole. */
function trimFloat(value: number): number {
  return Math.round(value * 1e9) / 1e9;
}

/** All eligible rows, ranked (ties share a rank, shown in name order). No limit. */
export function rankLeaderRows(
  rows: LeaderRow[],
  stat: Pick<StatDef, 'sortDir' | 'isRate' | 'qualifier'>,
  minQualifier: number,
): RankedLeaderRow[] {
  const eligible = rows.filter(
    (r) =>
      (r.activity === undefined || r.activity > 0) &&
      (!stat.isRate || stat.qualifier === 'none' || r.qualifierValue >= (r.qualifierMin ?? minQualifier)),
  );
  const sorted = [...eligible].sort((a, b) => {
    const diff = stat.sortDir === 'asc' ? a.value - b.value : b.value - a.value;
    return diff !== 0 ? diff : collator.compare(a.name, b.name);
  });
  const ranked: RankedLeaderRow[] = [];
  let lastValue: number | null = null;
  let lastRank = 0;
  sorted.forEach((row, i) => {
    const rank = lastValue !== null && row.value === lastValue ? lastRank : i + 1;
    ranked.push({ ...row, rank });
    lastValue = row.value; lastRank = rank;
  });
  return ranked;
}

export function buildLeaderboard(rows: LeaderRow[], stat: StatDef, opts: BuildOpts): RankedLeaderRow[] {
  return rankLeaderRows(rows, stat, opts.minQualifier).slice(0, opts.limit);
}

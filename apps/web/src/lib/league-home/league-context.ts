import {
  DEFAULT_LEADER_CONFIG,
  leagueLeaderConfigSchema,
  leaderQualifierRule,
  playerQualifierMinimums,
  type LeagueLeaderConfig,
  type SectionId,
  type mergeWithThemeDefaults,
} from '@baseball/shared';

/** Ids of the home-page sections the league has enabled. */
export function enabledSections(theme: ReturnType<typeof mergeWithThemeDefaults>): Set<SectionId> {
  return new Set(theme.sections.filter((s) => s.enabled).map((s) => s.id));
}

/** Minimum PA and IP outs one player needs for rate-stat leaderboards. */
export type QualifierMins = { paMin: number; ipOutsMin: number };

/** The standings fields that say which team a row is and how many games it has played. */
export interface StandingGames {
  team_id: string | null;
  opponent_team_id: string | null;
  wins: number;
  losses: number;
  ties: number;
}

type TeamRef = { team_id: string | null; opponent_team_id: string | null };

const teamKey = (row: TeamRef): string | null => row.team_id ?? row.opponent_team_id;
const gamesOf = (row: StandingGames): number => row.wins + row.losses + row.ties;

/**
 * Parse the league's leader config (tolerating a malformed, hand-edited value by
 * falling back to defaults) and build the rate-stat qualifying rule: the top-40%
 * cutoff of PA and IP outs per own-team game over every player row, and a floor
 * per own-team game (see `leaderQualifierRule` in `@baseball/shared`).
 *
 * `gameStandings` sets the league's games, the cap on any team's: pass platform-team
 * rows only (non-null team_id) for a live season, since opponent rows aggregate
 * games against several teams; an imported season's historical teams hold their
 * own records, so pass every row there. `allStandings` gives each team its own
 * games. `players` must be every player row, opted-out ones included, so public
 * and signed-in viewers get the same cutoff.
 */
export function qualifierBasisFor(input: {
  gameStandings: StandingGames[];
  allStandings: StandingGames[];
  players: Array<TeamRef & { plate_appearances: number; innings_pitched_outs: number }>;
  leaderConfigRaw: unknown;
  level: string | null;
}): { leaderConfig: LeagueLeaderConfig; minsFor: (row: TeamRef) => QualifierMins } {
  const parsed = leagueLeaderConfigSchema.safeParse(input.leaderConfigRaw ?? {});
  const leaderConfig = parsed.success ? parsed.data : DEFAULT_LEADER_CONFIG;
  const leagueGames = input.gameStandings.reduce((max, r) => Math.max(max, gamesOf(r)), 0);
  const teamGames = new Map<string, number>();
  for (const row of input.allStandings) {
    const key = teamKey(row);
    if (key) teamGames.set(key, gamesOf(row));
  }
  const gamesFor = (row: TeamRef): number | undefined => {
    const key = teamKey(row);
    return key ? teamGames.get(key) : undefined;
  };
  const rule = leaderQualifierRule({
    leagueGames,
    players: input.players.map((p) => ({
      pa: p.plate_appearances,
      ipOuts: p.innings_pitched_outs,
      teamGames: gamesFor(p),
    })),
    overrides: leaderConfig.qualifierOverrides,
    level: input.level,
  });
  const minsFor = (row: TeamRef): QualifierMins => playerQualifierMinimums(rule, gamesFor(row));
  return { leaderConfig, minsFor };
}

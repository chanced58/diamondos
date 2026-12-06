import {
  deriveBattingStats,
  derivePitchingStats,
  mergeBattingStats,
  mergePitchingStats,
  type BattingLineupContext,
  type BattingStats,
  type GameEvent,
  type PitchingStats,
} from '@baseball/shared';
import {
  combinePlayerStats,
  spotlightRows,
  standingRow,
  teamStatRow,
  type PlayerSnapshotRow,
  type PlayerTeamInfo,
} from './aggregate';
import { computeOpponentStandings, computeStandings, computeStreaks, type GameRow } from './standings';
import type { LeagueSeasonSnapshot } from './write';

/** A completed league game a member team recorded. */
export type TeamGameRow = GameRow & { id: string; scheduled_at: string | null };

/** Everything the snapshot of a league whose teams create their own games is built from. */
export interface TeamGameLeagueInputs {
  /** Active platform member teams (seeded into the standings). */
  memberTeamIds: string[];
  /** Active opponent-team members. */
  opponentTeamIds: string[];
  divisionOf: Map<string, string | null>;
  teamNames: Map<string, string>;
  opponentNames: Map<string, string>;
  /** The season's completed, non-tournament games of member teams. */
  games: TeamGameRow[];
  /** Those games' events, reset and reverted ones already removed. */
  events: GameEvent[];
  lineupsByGameId: Map<string, BattingLineupContext>;
  /**
   * Every `players` row credited in the events (whatever team they are on now).
   * Guest-only identities (`players.is_guest_only`) get no line, as before.
   */
  players: { id: string; firstName: string; lastName: string; isGuestOnly?: boolean }[];
  optOut: Map<string, boolean>;
}

const PAYLOAD_PLAYER_KEYS = ['batterId', 'pitcherId', 'runnerId'] as const;

function gameIdOf(event: GameEvent): string | undefined {
  const row = event as unknown as { game_id?: string; gameId?: string };
  return row.game_id ?? row.gameId;
}

function payloadOf(event: GameEvent): Record<string, unknown> {
  return ((event as unknown as { payload?: Record<string, unknown> }).payload ?? {}) as Record<string, unknown>;
}

function mergeInto<T>(target: Map<string, T>, lines: Map<string, T>, merge: (a: T, b: T) => T): void {
  for (const [id, line] of lines) {
    const existing = target.get(id);
    target.set(id, existing ? merge(existing, line) : line);
  }
}

/**
 * The snapshot of a league whose teams create their own games, crediting each
 * game to the team that played it: a player gets one `team` line per team he
 * played for and one `season` line under the team of his latest game, so a
 * trade or release moves no past games. Pure.
 */
export function buildTeamGameSnapshot(
  inputs: TeamGameLeagueInputs,
  leagueId: string,
  season: string,
  statInnings: number,
): LeagueSeasonSnapshot {
  const realPlayers = new Set(inputs.players.filter((p) => !p.isGuestOnly).map((p) => p.id));
  const names = new Map(inputs.players.map((p) => [p.id, p]));
  const games = inputs.games
    .map((g, index) => ({ g, index }))
    .sort((a, b) => (a.g.scheduled_at ?? '').localeCompare(b.g.scheduled_at ?? '') || a.index - b.index)
    .map(({ g }) => g);
  const gameOrder = new Map(games.map((g, index) => [g.id, index]));
  const teamOfGame = new Map(games.map((g) => [g.id, g.team_id]));

  // Each team's events, and each player's latest game (by date) and its team.
  const eventsByTeam = new Map<string, GameEvent[]>();
  const latestGame = new Map<string, { order: number; teamId: string }>();
  for (const event of inputs.events) {
    const gameId = gameIdOf(event);
    const teamId = gameId ? teamOfGame.get(gameId) : undefined;
    if (!gameId || !teamId) continue;
    const teamEvents = eventsByTeam.get(teamId);
    if (teamEvents) teamEvents.push(event);
    else eventsByTeam.set(teamId, [event]);
    const order = gameOrder.get(gameId) ?? 0;
    const payload = payloadOf(event);
    for (const key of PAYLOAD_PLAYER_KEYS) {
      const id = payload[key];
      if (typeof id !== 'string' || !realPlayers.has(id)) continue;
      const seen = latestGame.get(id);
      if (!seen || order >= seen.order) latestGame.set(id, { order, teamId });
    }
  }

  const teamName = (teamId: string) => inputs.teamNames.get(teamId) ?? '';
  const playerInfo = (playerId: string, teamId: string): PlayerTeamInfo => ({
    teamId,
    teamName: teamName(teamId),
    firstName: names.get(playerId)?.firstName ?? '',
    lastName: names.get(playerId)?.lastName ?? '',
    optOut: inputs.optOut.get(playerId) ?? false,
  });
  const onlyReal = <T>(lines: Map<string, T>) => new Map([...lines].filter(([id]) => realPlayers.has(id)));

  const players: PlayerSnapshotRow[] = [];
  const battingByTeam = new Map<string, Map<string, BattingStats>>();
  const pitchingByTeam = new Map<string, Map<string, PitchingStats>>();
  const seasonBatting = new Map<string, BattingStats>();
  const seasonPitching = new Map<string, PitchingStats>();
  // Fallback for a player with a line but no id in a payload (a recovered stub):
  // the team of his latest team game.
  const lastTeamGame = new Map<string, number>();
  for (const g of games) lastTeamGame.set(g.team_id, gameOrder.get(g.id) ?? 0);
  const fallbackTeam = new Map<string, string>();

  for (const [teamId, events] of eventsByTeam) {
    const batting = onlyReal(deriveBattingStats(events, inputs.players, inputs.lineupsByGameId));
    const pitching = onlyReal(derivePitchingStats(events, inputs.players, statInnings));
    battingByTeam.set(teamId, batting);
    pitchingByTeam.set(teamId, pitching);
    const ids = new Set([...batting.keys(), ...pitching.keys()]);
    for (const id of ids) {
      const current = fallbackTeam.get(id);
      if (!current || (lastTeamGame.get(teamId) ?? 0) >= (lastTeamGame.get(current) ?? 0)) fallbackTeam.set(id, teamId);
    }
    const teamOf = new Map([...ids].map((id) => [id, playerInfo(id, teamId)]));
    players.push(...combinePlayerStats({ batting, pitching, fielding: new Map(), teamOf, leagueId, season, scope: 'team' }));
    mergeInto(seasonBatting, batting, mergeBattingStats);
    mergeInto(seasonPitching, pitching, (a, b) => mergePitchingStats(a, b, statInnings));
  }

  const seasonIds = new Set([...seasonBatting.keys(), ...seasonPitching.keys()]);
  const seasonTeamOf = new Map(
    [...seasonIds].map((id) => [id, playerInfo(id, latestGame.get(id)?.teamId ?? fallbackTeam.get(id) ?? '')]),
  );
  const seasonPlayers = combinePlayerStats({
    batting: seasonBatting,
    pitching: seasonPitching,
    fielding: new Map(),
    teamOf: seasonTeamOf,
    leagueId,
    season,
    scope: 'season',
  });
  players.push(...seasonPlayers);

  const standings = computeStandings(games, inputs.memberTeamIds);
  const opponentStandings = computeOpponentStandings(games, inputs.opponentTeamIds);
  const streaks = computeStreaks(games, inputs.opponentTeamIds);

  const teamStats = [...standings].map(([teamId, record]) =>
    teamStatRow({
      leagueId,
      season,
      teamId,
      teamName: teamName(teamId),
      record,
      batting: battingByTeam.get(teamId)?.values() ?? [],
      pitching: pitchingByTeam.get(teamId)?.values() ?? [],
      statInnings,
    }),
  );

  const standingRows = [
    ...[...standings].map(([teamId, record]) =>
      standingRow({
        leagueId,
        season,
        teamId,
        opponentTeamId: null,
        divisionId: inputs.divisionOf.get(teamId) ?? null,
        teamName: teamName(teamId),
        record,
        streak: streaks.get(teamId),
      }),
    ),
    ...[...opponentStandings].map(([opponentTeamId, record]) =>
      standingRow({
        leagueId,
        season,
        teamId: null,
        opponentTeamId,
        divisionId: inputs.divisionOf.get(opponentTeamId) ?? null,
        teamName: inputs.opponentNames.get(opponentTeamId) ?? '',
        record,
        streak: streaks.get(opponentTeamId),
      }),
    ),
  ];

  return { players, standings: standingRows, teamStats, spotlights: spotlightRows(seasonPlayers, teamStats, leagueId, season) };
}

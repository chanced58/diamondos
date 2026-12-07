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
import { remapLines } from './player-merges';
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
  /** Opt-outs, already combined (`combinedOptOut`) for the season's player combines. */
  optOut: Map<string, boolean>;
  /** The season's player combines, duplicate id → kept id (`mergeMapForSeason`); absent = none. */
  mergeMap?: ReadonlyMap<string, string>;
}

function gameIdOf(event: GameEvent): string | undefined {
  const row = event as unknown as { game_id?: string; gameId?: string };
  return row.game_id ?? row.gameId;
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
  const teamOfGame = new Map(games.map((g) => [g.id, g.team_id]));

  // Each game's events. Lines are built game by game (oldest first) so each
  // player's latest game is the last one he was credited in, recovered
  // lineup appearances included.
  const eventsByGame = new Map<string, GameEvent[]>();
  for (const event of inputs.events) {
    const gameId = gameIdOf(event);
    if (!gameId || !teamOfGame.has(gameId)) continue;
    const gameEvents = eventsByGame.get(gameId);
    if (gameEvents) gameEvents.push(event);
    else eventsByGame.set(gameId, [event]);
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
  const mergePitching = (a: PitchingStats, b: PitchingStats) => mergePitchingStats(a, b, statInnings);
  const mergeMap = inputs.mergeMap ?? new Map<string, string>();

  const battingByTeam = new Map<string, Map<string, BattingStats>>();
  const pitchingByTeam = new Map<string, Map<string, PitchingStats>>();
  const latestTeam = new Map<string, string>();
  for (const game of games) {
    const events = eventsByGame.get(game.id);
    if (!events) continue;
    const batting = remapLines(onlyReal(deriveBattingStats(events, inputs.players, inputs.lineupsByGameId)), mergeMap, mergeBattingStats);
    const pitching = remapLines(onlyReal(derivePitchingStats(events, inputs.players, statInnings)), mergeMap, mergePitching);
    if (!battingByTeam.has(game.team_id)) battingByTeam.set(game.team_id, new Map());
    if (!pitchingByTeam.has(game.team_id)) pitchingByTeam.set(game.team_id, new Map());
    mergeInto(battingByTeam.get(game.team_id)!, batting, mergeBattingStats);
    mergeInto(pitchingByTeam.get(game.team_id)!, pitching, mergePitching);
    for (const id of [...batting.keys(), ...pitching.keys()]) latestTeam.set(id, game.team_id);
  }

  const players: PlayerSnapshotRow[] = [];
  const seasonBatting = new Map<string, BattingStats>();
  const seasonPitching = new Map<string, PitchingStats>();
  for (const teamId of new Set([...battingByTeam.keys(), ...pitchingByTeam.keys()])) {
    const batting = battingByTeam.get(teamId) ?? new Map<string, BattingStats>();
    const pitching = pitchingByTeam.get(teamId) ?? new Map<string, PitchingStats>();
    const ids = new Set([...batting.keys(), ...pitching.keys()]);
    const teamOf = new Map([...ids].map((id) => [id, playerInfo(id, teamId)]));
    players.push(...combinePlayerStats({ batting, pitching, fielding: new Map(), teamOf, leagueId, season, scope: 'team' }));
    mergeInto(seasonBatting, batting, mergeBattingStats);
    mergeInto(seasonPitching, pitching, mergePitching);
  }

  const seasonIds = new Set([...seasonBatting.keys(), ...seasonPitching.keys()]);
  const seasonTeamOf = new Map([...seasonIds].map((id) => [id, playerInfo(id, latestTeam.get(id) ?? '')]));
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

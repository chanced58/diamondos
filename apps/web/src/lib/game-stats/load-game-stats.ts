/**
 * Loads one game's events/lineups/rosters and derives every stat the stats
 * page renders and the Home Team and MaxPreps exports need, so the page and
 * every export show the same numbers.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  EventType,
  deriveBattingStats,
  derivePitchingStats,
  weAreHome,
  computeOpponentBatting,
  applyPitchReverted,
  computeLineScore,
  hasPitchingAppearance,
} from '@baseball/shared';
import type { BattingStats, GameChangerPitchingLine, ImportedPlayerLinePayload, PitchingStats, OppBattingRow } from '@baseball/shared';
import { loadEventsForTeamGames } from '@/lib/league-games/paired-book';
import { fetchAllEventsForGames } from '@/lib/stats/fetch-events';
import type { ImportedPitchingCounts } from './pitching-counts';
import {
  DB_TO_POSITION,
  computeFieldingStats,
  computeBaserunningStats,
  type FieldingStatRow,
  type LineupEntry,
} from './derive';

export interface RosterPlayer {
  id: string;
  firstName: string;
  lastName: string;
  /** The number he wears on this team, else the last one he wore here. */
  jerseyNumber: number | null;
  /** He is on the team today and `jerseyNumber` is his; false for a former or deactivated player. */
  wearsNumberNow: boolean;
}

/** An opponent's player: whose number is whose today doesn't matter. */
type OpponentRosterPlayer = Omit<RosterPlayer, 'wearsNumberNow'>;

/** Parse a jersey number, preserving 0. Returns null only when unparseable. */
function parseJersey(value: string | number | null | undefined): number | null {
  if (value == null) return null;
  if (typeof value === 'number') return value;
  const n = parseInt(value, 10);
  return Number.isNaN(n) ? null : n;
}

export interface GameStatsBundle {
  game: {
    id: string;
    teamId: string;
    opponentName: string | null;
    locationType: string;
    neutralHomeTeam: string | null;
    status: string;
    seasonId: string | null;
    opponentTeamId: string | null;
    scheduledAt: string | null;
    timeZone: string | null;
  };
  teamName: string;
  isHome: boolean;
  ourBatting: BattingStats[];
  oppBatting: OppBattingRow[];
  ourPitching: PitchingStats[];
  oppPitching: PitchingStats[];
  ourFielding: FieldingStatRow[];
  oppFielding: FieldingStatRow[];
  lineScore: ReturnType<typeof computeLineScore>;
  baserunning: Record<string, { sb: number; cs: number }>;
  /** Pitches and batters faced from an imported GameChanger line; the reducers count pitches only from plays. */
  importedPitching: ImportedPitchingCounts;
  roster: RosterPlayer[];
}

interface PlayerRow {
  id: string;
  first_name: string;
  last_name: string;
  jersey_number: number | null;
}

interface CurrentPlayerRow extends PlayerRow {
  is_active: boolean;
}

interface FormerPlayerRow extends PlayerRow {
  is_guest_only: boolean | null;
}

/**
 * Everyone who played for our side but isn't among the team's players now
 * (traded or released): our starting lineup, whoever came in for us or took
 * the mound, and the players a GameChanger import credits. Guests stay out.
 */
async function loadFormerPlayers(
  db: SupabaseClient,
  gameId: string,
  events: Record<string, unknown>[],
  lineupPlayerIds: readonly string[],
  guestIds: ReadonlySet<string>,
  currentRoster: readonly PlayerRow[],
): Promise<PlayerRow[]> {
  const known = new Set(currentRoster.map((p) => p.id));
  const missing = new Set<string>();
  const note = (playerId: unknown) => {
    if (typeof playerId === 'string' && !known.has(playerId) && !guestIds.has(playerId)) missing.add(playerId);
  };
  lineupPlayerIds.forEach(note);
  for (const event of events) {
    const payload = (event.payload ?? {}) as Record<string, unknown>;
    if (event.event_type === EventType.IMPORTED_PLAYER_LINE) note(payload.playerId);
    else if (event.event_type === EventType.SUBSTITUTION && !payload.isOpponentSubstitution) note(payload.inPlayerId);
    else if (event.event_type === EventType.PITCHING_CHANGE && !payload.isOpponentChange) note(payload.newPitcherId);
  }
  if (missing.size === 0) return [];

  const { data, error } = await db
    .from('players')
    .select('id, first_name, last_name, jersey_number, is_guest_only')
    .in('id', [...missing]);
  if (error) {
    console.error('loadGameStats: read failed', { gameId, table: 'players (former)', error: error.message });
    throw new Error(`Failed to load stats for game ${gameId}`);
  }
  return ((data ?? []) as FormerPlayerRow[]).filter((p) => !p.is_guest_only);
}

interface MembershipNumber {
  player_id: string;
  jersey_number: number | null;
}

/**
 * The number each player last wore on this team, by player. `players` has only
 * today's: none once he is deactivated, another team's once he is traded.
 */
function lastNumbers(memberships: readonly MembershipNumber[]): Map<string, number> {
  const numbers = new Map<string, number>();
  // Newest first, so the first number found is the last one worn.
  for (const { player_id, jersey_number } of memberships) {
    if (jersey_number !== null && !numbers.has(player_id)) numbers.set(player_id, jersey_number);
  }
  return numbers;
}

/**
 * Batters faced as the export gave it, undefined when it didn't. Imports made
 * before a missing value was kept as null stored it as 0, which a pitcher with
 * outs, hits, walks, strikeouts or hit batters can't have.
 */
function knownBattersFaced({ battersFaced, outs, h, bb, so, hbp }: GameChangerPitchingLine): number | undefined {
  if (battersFaced === null) return undefined;
  return battersFaced === 0 && outs + h + bb + so + hbp > 0 ? undefined : battersFaced;
}

/** An imported GameChanger pitching line's pitches and batters faced, by player. */
function importedPitchingOf(events: Record<string, unknown>[]): GameStatsBundle['importedPitching'] {
  const result: GameStatsBundle['importedPitching'] = {};
  for (const event of events) {
    if (event.event_type !== EventType.IMPORTED_PLAYER_LINE) continue;
    const { playerId, pitching } = (event.payload ?? {}) as Partial<ImportedPlayerLinePayload>;
    if (playerId && pitching) result[playerId] = { pitches: pitching.pitches, battersFaced: knownBattersFaced(pitching) };
  }
  return result;
}

/**
 * Fetch and derive all stats for a game. Returns null when the game does not
 * exist; callers handle auth and the not-yet-started guard.
 */
export async function loadGameStats(
  db: SupabaseClient,
  gameId: string,
): Promise<GameStatsBundle | null> {
  const { data: game, error: gameError } = await db
    .from('games')
    .select(
      'id, team_id, opponent_name, location_type, neutral_home_team, status, home_score, away_score, season_id, opponent_team_id, scheduled_at, time_zone, league_game_id, result_source',
    )
    .eq('id', gameId)
    .single();

  // PGRST116 = no rows matched (genuine not-found); any other error is a real
  // failure that must not be silently treated as a missing game.
  if (gameError && gameError.code !== 'PGRST116') {
    console.error('loadGameStats: game lookup failed', { gameId, error: gameError.message });
    throw new Error(`Failed to load game ${gameId}`);
  }
  if (!game) return null;

  const [lineupResult, eventsResult, rosterResult, teamResult, opponentPlayersResult, opponentLineupResult, membershipResult] =
    await Promise.all([
      db
        .from('game_lineups')
        .select('player_id, batting_order, starting_position, is_guest, players(id, first_name, last_name, jersey_number)')
        .eq('game_id', gameId)
        .order('batting_order', { ascending: true, nullsFirst: false }),
      // A league game the other team scored reads that team's book, translated for us.
      (game.result_source === 'paired'
        ? loadEventsForTeamGames(db, game.team_id, [game], null)
        : fetchAllEventsForGames(db, [gameId], null)
      ).then(
        (data) => ({ data, error: null as { message: string } | null }),
        (error: Error) => ({ data: null, error: { message: error.message } }),
      ),
      // Fetch ALL players (not just active) so deactivated players who
      // participated in this game still resolve their names in stats.
      db
        .from('players')
        .select('id, first_name, last_name, jersey_number, is_active')
        .eq('team_id', game.team_id)
        .order('last_name'),
      db.from('teams').select('*').eq('id', game.team_id).single(),
      game.opponent_team_id
        ? db
            .from('opponent_players')
            .select('id, first_name, last_name, jersey_number')
            .eq('opponent_team_id', game.opponent_team_id)
            .order('last_name')
        : Promise.resolve({ data: [] as { id: string; first_name: string; last_name: string; jersey_number: string | null }[] }),
      game.opponent_team_id
        ? db
            .from('opponent_game_lineups')
            .select('opponent_player_id, batting_order, starting_position, opponent_players(id, first_name, last_name, jersey_number)')
            .eq('game_id', gameId)
            .order('batting_order', { ascending: true, nullsFirst: false })
        : Promise.resolve({ data: [] as { opponent_player_id: string; batting_order: number | null; starting_position: string | null; opponent_players: unknown }[] }),
      db
        .from('player_team_memberships')
        .select('player_id, jersey_number')
        .eq('team_id', game.team_id)
        .order('joined_at', { ascending: false }),
    ]);

  // The lineup, events, and roster reads drive every derived stat — a silent
  // failure here would export wrong numbers, so fail loudly instead.
  for (const [table, result] of [
    ['game_lineups', lineupResult],
    ['game_events', eventsResult],
    ['players', rosterResult],
    ['player_team_memberships', membershipResult],
  ] as const) {
    if (result.error) {
      console.error('loadGameStats: read failed', { gameId, table, error: result.error.message });
      throw new Error(`Failed to load stats for game ${gameId}`);
    }
  }

  const teamName = teamResult.data?.name ?? 'Our Team';

  const lineup: LineupEntry[] = (lineupResult.data ?? []).map((l) => {
    const p = l.players as unknown as { id: string; first_name: string; last_name: string; jersey_number: number | null } | null;
    return {
      playerId: l.player_id as string,
      battingOrder: (l.batting_order as number | null) ?? 0,
      startingPosition: l.starting_position ? (DB_TO_POSITION[l.starting_position] ?? l.starting_position) : null,
      player: {
        id: p?.id ?? null,
        firstName: p?.first_name ?? '',
        lastName: p?.last_name ?? '',
        jerseyNumber: p?.jersey_number ?? null,
      },
    };
  });

  const opponentLineup: LineupEntry[] = (opponentLineupResult.data ?? []).map((l) => {
    const p = l.opponent_players as unknown as { id: string; first_name: string; last_name: string; jersey_number: string | null } | null;
    return {
      playerId: l.opponent_player_id as string,
      battingOrder: (l.batting_order as number | null) ?? 0,
      startingPosition: l.starting_position ? (DB_TO_POSITION[l.starting_position] ?? l.starting_position) : null,
      player: {
        id: p?.id ?? null,
        firstName: p?.first_name ?? '',
        lastName: p?.last_name ?? '',
        jerseyNumber: parseJersey(p?.jersey_number),
      },
    };
  });

  const opponentRoster: OpponentRosterPlayer[] = (opponentPlayersResult.data ?? []).map((p) => ({
    id: p.id,
    firstName: p.first_name,
    lastName: p.last_name,
    jerseyNumber: parseJersey(p.jersey_number),
  }));

  // ── Filter out reverted events ──────────────────────────────────────────────
  const allEvents = (eventsResult.data ?? []) as Record<string, unknown>[];
  // Find most recent game_start (skip game_reset boundary)
  const lastResetIndex = allEvents.map((e) => e.event_type).lastIndexOf('game_reset');
  const activeEvents = lastResetIndex === -1 ? allEvents : allEvents.slice(lastResetIndex + 1);
  const effectiveEvents = applyPitchReverted(activeEvents);

  // ── Our roster ──────────────────────────────────────────────────────────────
  const currentRoster = (rosterResult.data ?? []) as CurrentPlayerRow[];
  const lineupRows = (lineupResult.data ?? []) as unknown as { player_id: string; is_guest: boolean | null }[];
  const guestIds = new Set(lineupRows.filter((row) => row.is_guest).map((row) => row.player_id));
  // Traded and released players keep the line they earned in this game. A row that reads
  // the other team's book gets no imported lines (loadEventsForTeamGames).
  const formerPlayers = await loadFormerPlayers(
    db, gameId, effectiveEvents, lineupRows.map((row) => row.player_id), guestIds, currentRoster,
  );
  const numbersWorn = lastNumbers((membershipResult.data ?? []) as MembershipNumber[]);
  const teamRoster: RosterPlayer[] = [
    ...currentRoster.map((p) => ({
      ...p,
      jersey_number: p.jersey_number ?? numbersWorn.get(p.id) ?? null,
      wearsNumberNow: p.is_active && p.jersey_number !== null,
    })),
    ...formerPlayers.map((p) => ({ ...p, jersey_number: numbersWorn.get(p.id) ?? null, wearsNumberNow: false })),
  ].map((p) => ({
    id: p.id, firstName: p.first_name, lastName: p.last_name, jerseyNumber: p.jersey_number, wearsNumberNow: p.wearsNumberNow,
  }));

  // ── Batting stats (our team) ────────────────────────────────────────────────
  const ourPlayers = teamRoster.map((p) => ({ id: p.id, firstName: p.firstName, lastName: p.lastName }));
  const ourPlayerIds = new Set(teamRoster.map((p) => p.id));

  const isHome = weAreHome(game.location_type, game.neutral_home_team);
  const ourLineupForInference = lineup
    .filter((l) => l.playerId && l.battingOrder > 0)
    .map((l) => ({ playerId: l.playerId, battingOrder: l.battingOrder }));
  const lineupsByGameId = new Map([[gameId, { ourLineup: ourLineupForInference, isHome }]]);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ourBattingMap = deriveBattingStats(effectiveEvents as any, ourPlayers, lineupsByGameId);
  const ourBatting: BattingStats[] = Array.from(ourBattingMap.values())
    // A pinch or courtesy runner has a line without ever batting.
    .filter((s) => ourPlayerIds.has(s.playerId) && s.plateAppearances + s.runs + (s.stolenBases ?? 0) > 0);

  // ── Pitching stats (both teams) ─────────────────────────────────────────────
  const allPlayersForPitching = [
    ...teamRoster.map((p) => ({ id: p.id, firstName: p.firstName, lastName: p.lastName })),
    ...opponentRoster.map((p) => ({ id: p.id, firstName: p.firstName, lastName: p.lastName })),
  ];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const allPitchingMap = derivePitchingStats(effectiveEvents as any, allPlayersForPitching);

  const oppPlayerIds = new Set(opponentRoster.map((p) => p.id));

  // Not totalPitches alone: an imported GameChanger line has outs but no pitches.
  const ourPitching: PitchingStats[] = Array.from(allPitchingMap.values())
    .filter((s) => ourPlayerIds.has(s.playerId) && hasPitchingAppearance(s));
  const oppPitching: PitchingStats[] = Array.from(allPitchingMap.values())
    .filter((s) => oppPlayerIds.has(s.playerId) && hasPitchingAppearance(s));

  // ── Opponent batting (simplified) ───────────────────────────────────────────
  const oppPlayerNameMap = new Map(opponentRoster.map((p) => [p.id, `${p.firstName} ${p.lastName}`]));
  for (const entry of opponentLineup) {
    if (!oppPlayerNameMap.has(entry.playerId)) {
      oppPlayerNameMap.set(entry.playerId, `${entry.player.firstName} ${entry.player.lastName}`);
    }
  }
  const oppBatting = computeOpponentBatting(effectiveEvents, oppPlayerNameMap);

  // ── Fielding stats (our team) ───────────────────────────────────────────────
  const ourPlayerNameMap = new Map<string, { name: string; position: string }>();
  for (const entry of lineup) {
    ourPlayerNameMap.set(entry.playerId, {
      name: `${entry.player.firstName} ${entry.player.lastName}`,
      position: entry.startingPosition ?? '',
    });
  }
  for (const p of teamRoster) {
    if (!ourPlayerNameMap.has(p.id)) {
      ourPlayerNameMap.set(p.id, { name: `${p.firstName} ${p.lastName}`, position: '' });
    }
  }

  const ourFielding = computeFieldingStats(effectiveEvents, lineup, isHome, ourPlayerNameMap);

  // ── Fielding stats (opponent) ─────────────────────────────────────────────
  const oppFieldingNameMap = new Map<string, { name: string; position: string }>();
  for (const entry of opponentLineup) {
    oppFieldingNameMap.set(entry.playerId, {
      name: `${entry.player.firstName} ${entry.player.lastName}`,
      position: entry.startingPosition ?? '',
    });
  }
  for (const p of opponentRoster) {
    if (!oppFieldingNameMap.has(p.id)) {
      oppFieldingNameMap.set(p.id, { name: `${p.firstName} ${p.lastName}`, position: '' });
    }
  }

  const oppFielding = computeFieldingStats(effectiveEvents, opponentLineup, isHome, oppFieldingNameMap, true);

  // ── Baserunning + line score ────────────────────────────────────────────────
  const baserunning = computeBaserunningStats(effectiveEvents, ourPlayerIds);
  const lineScore = computeLineScore(effectiveEvents);

  return {
    game: {
      id: game.id,
      teamId: game.team_id,
      opponentName: game.opponent_name,
      locationType: game.location_type,
      neutralHomeTeam: game.neutral_home_team,
      status: game.status,
      seasonId: game.season_id,
      opponentTeamId: game.opponent_team_id,
      scheduledAt: game.scheduled_at,
      timeZone: game.time_zone,
    },
    teamName,
    isHome,
    ourBatting,
    oppBatting,
    ourPitching,
    oppPitching,
    ourFielding,
    oppFielding,
    lineScore,
    baserunning,
    importedPitching: importedPitchingOf(effectiveEvents),
    roster: teamRoster,
  };
}

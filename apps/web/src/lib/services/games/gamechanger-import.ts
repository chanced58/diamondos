import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import {
  buildGameChangerImportEvents,
  gameChangerCommitInputSchema,
  gameChangerPreviewInputSchema,
  gameImportRefusal,
  gameImportRemoveInputSchema,
  getRequiredRestDays,
  importScores,
  isImportedBook,
  parseGameChangerGameExport,
  suggestRosterMatches,
  weAreHome,
  type GameChangerGameExport,
  type GameChangerMatchDecision,
  type PitchComplianceRule,
  type RosterMatchCandidate,
  type RosterMatchSuggestion,
} from '@baseball/shared';
import { refreshAfterGameResult, type GameResultTarget } from '@/lib/games/finalize';
import { fetchGameEventLog } from '@/lib/games/fetch-game-event-log';
import { reportError } from '@/lib/errors/report-error';
import { STALE_EDIT_MESSAGE } from '../player-development/messages';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '../result';
import { prepareRosterPlayers, type RosterPlayerRow } from '../roster/add-roster-players';
import { bulkRosterError } from '../roster/bulk-roster-errors';
import { concurrentWriteRefusal } from '../write-conflict';
import { authorizeGameCoach, resolveGameViewer } from './authorize';

/**
 * GameChanger game import (web only): a coach picks a game on their schedule,
 * uploads GameChanger's single-game stats export, matches each row to a
 * roster player and imports the box score into the game's own log through
 * `import_game_box_score_with_players` (which also adds the rows matched to a
 * new player), or takes it out again through `remove_game_import`. Both
 * functions re-check, under the game row's lock, everything these services check
 * first.
 */

const FAILED = 'Something went wrong. Please try again.';
const NOT_IMPORTED = 'This game has no GameChanger import.';

export interface ImportableGame {
  id: string;
  scheduledAt: string;
  timeZone: string | null;
  opponentName: string | null;
  status: string;
  /** Why the game can't take an import (`gameImportRefusal`), or null. */
  refusal: string | null;
  /** The game's log already is an import (a new one replaces it). */
  imported: boolean;
}

export interface GameChangerImportPreview {
  game: {
    id: string;
    scheduledAt: string;
    timeZone: string | null;
    opponentName: string | null;
    ourSide: 'home' | 'away';
    leagueGame: boolean;
    /** Pitch counts and catcher innings are saved only for a game in a season. */
    hasSeason: boolean;
    /** The row's `updated_at` exactly as read; the commit sends it back. */
    updatedAt: string;
    imported: boolean;
  };
  parsed: GameChangerGameExport;
  roster: RosterMatchCandidate[];
  suggestions: RosterMatchSuggestion[];
}

const listInputSchema = z.object({ teamId: z.string().uuid() });

type AuthorizedGame = Extract<Awaited<ReturnType<typeof authorizeGameCoach>>, { ok: true }>['data'];

/** The game as the import needs it: the authorized row plus its season and `updated_at`. */
interface ImportGame extends AuthorizedGame {
  id: string;
  season_id: string | null;
  updated_at: string;
}

// ---------------------------------------------------------------------------
// List

/** The team's games, newest first, each with whether it can take an import. Coaches only. */
export async function listImportableGames(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<ImportableGame[]>> {
  const parsed = listInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { teamId } = parsed.data;

  const viewer = await resolveGameViewer(db, actorUserId, teamId);
  if (!viewer) return serviceError('not_found', 'Team not found.');
  if (!viewer.isCoach) return serviceError('forbidden', 'Only coaches can import games.');

  try {
    const { data, error } = await db
      .from('games')
      .select('id, scheduled_at, time_zone, opponent_name, status, tournament_id, league_game_id')
      .eq('team_id', teamId)
      .order('scheduled_at', { ascending: false });
    if (error) throw error;
    const games = (data ?? []) as Array<{
      id: string; scheduled_at: string; time_zone: string | null; opponent_name: string | null;
      status: string; tournament_id: string | null; league_game_id: string | null;
    }>;
    if (games.length === 0) return serviceOk([]);

    const [logs, manualResults] = await Promise.all([
      loadLogStates(db, games.map((g) => g.id)),
      loadManualResultIds(db, games.map((g) => g.league_game_id).filter((id): id is string => id !== null)),
    ]);

    return serviceOk(
      games.map((game) => {
        const log = logs.get(game.id) ?? { hasPlays: false, isImport: false };
        const hasManualResult = game.league_game_id !== null && manualResults.has(game.league_game_id);
        return {
          id: game.id,
          scheduledAt: game.scheduled_at,
          timeZone: game.time_zone,
          opponentName: game.opponent_name,
          status: game.status,
          refusal: gameImportRefusal({ status: game.status, tournamentId: game.tournament_id }, log, hasManualResult),
          imported: log.isImport,
        };
      }),
    );
  } catch (err) {
    console.error(`[games.import] list failed team=${teamId} actor=${actorUserId}:`, err);
    reportError('games.import', err, { userId: actorUserId, teamId, details: { step: 'list' } });
    return serviceError('failed', FAILED);
  }
}

const LOG_STATE_CONCURRENCY = 10;
const ID_CHUNK = 100;

/**
 * Per game, whether its effective log (after its last game_reset) has any
 * event and whether it is an import, read without loading whole logs: the
 * resets and summaries of every game (a partial index covers them), then each
 * game's last event. The same rule as the database's import check.
 */
async function loadLogStates(
  db: SupabaseClient,
  gameIds: string[],
): Promise<Map<string, { hasPlays: boolean; isImport: boolean }>> {
  const lastReset = new Map<string, number>();
  const lastSummary = new Map<string, number>();
  for (let i = 0; i < gameIds.length; i += ID_CHUNK) {
    const { data, error } = await db
      .from('game_events')
      .select('game_id, event_type, sequence_number')
      .in('game_id', gameIds.slice(i, i + ID_CHUNK))
      .in('event_type', ['game_reset', 'imported_game_summary']);
    if (error) throw error;
    for (const row of (data ?? []) as Array<{ game_id: string; event_type: string; sequence_number: number }>) {
      const seen = row.event_type === 'game_reset' ? lastReset : lastSummary;
      seen.set(row.game_id, Math.max(seen.get(row.game_id) ?? -1, row.sequence_number));
    }
  }

  const states = new Map<string, { hasPlays: boolean; isImport: boolean }>();
  for (let i = 0; i < gameIds.length; i += LOG_STATE_CONCURRENCY) {
    await Promise.all(
      gameIds.slice(i, i + LOG_STATE_CONCURRENCY).map(async (gameId) => {
        const { data, error } = await db
          .from('game_events')
          .select('sequence_number')
          .eq('game_id', gameId)
          .order('sequence_number', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (error) throw error;
        const last = (data as { sequence_number: number } | null)?.sequence_number;
        const reset = lastReset.get(gameId) ?? -1;
        states.set(gameId, {
          hasPlays: last !== undefined && last > reset,
          isImport: (lastSummary.get(gameId) ?? -1) > reset,
        });
      }),
    );
  }
  return states;
}

async function loadManualResultIds(db: SupabaseClient, leagueGameIds: string[]): Promise<Set<string>> {
  const ids = new Set<string>();
  for (let i = 0; i < leagueGameIds.length; i += ID_CHUNK) {
    const { data, error } = await db
      .from('league_game_manual_results')
      .select('league_game_id')
      .in('league_game_id', leagueGameIds.slice(i, i + ID_CHUNK));
    if (error) throw error;
    for (const row of (data ?? []) as Array<{ league_game_id: string }>) ids.add(row.league_game_id);
  }
  return ids;
}

// ---------------------------------------------------------------------------
// Shared steps of preview and commit

type Step<T> = { ok: true; value: T } | { ok: false; result: ServiceResult<never> };

/**
 * Authorizes the coach, holds the game to the team the import is for and
 * refuses a game that can't take an import. Answers the game with its season
 * and exact `updated_at`, and whether its log already is an import.
 */
async function loadImportableGame(
  db: SupabaseClient,
  actorUserId: string,
  teamId: string,
  gameId: string,
): Promise<Step<{ game: ImportGame; imported: boolean }>> {
  const auth = await authorizeGameCoach(db, actorUserId, gameId);
  if (!auth.ok) return { ok: false, result: auth };
  if (auth.data.team_id !== teamId) return { ok: false, result: serviceError('not_found', 'Game not found.') };

  const [row, log, manual] = await Promise.all([
    db.from('games').select('id, season_id, updated_at').eq('id', gameId).maybeSingle(),
    fetchGameEventLog(db, gameId),
    auth.data.league_game_id
      ? db
          .from('league_game_manual_results')
          .select('league_game_id')
          .eq('league_game_id', auth.data.league_game_id)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);
  const failure = row.error ?? log.error ?? manual.error ?? (row.data ? null : { message: 'game row not found' });
  if (failure || !row.data || !log.data) {
    return { ok: false, result: failed('load', failure, { gameId, userId: actorUserId, teamId }) };
  }

  const events = log.data;
  const lastReset = events.map((e) => e.event_type).lastIndexOf('game_reset');
  const imported = isImportedBook(events);
  const refusal = gameImportRefusal(
    { status: auth.data.status, tournamentId: auth.data.tournament_id },
    { hasPlays: events.length > lastReset + 1, isImport: imported },
    manual.data !== null,
  );
  if (refusal) return { ok: false, result: serviceError('conflict', refusal) };

  const extra = row.data as { id: string; season_id: string | null; updated_at: string };
  return { ok: true, value: { game: { ...auth.data, ...extra }, imported } };
}

/**
 * The players an import may credit: the team's players (`players.team_id`)
 * and every player with a membership on the team, active or ended — the set
 * the database accepts for pitch counts and catcher innings. Active means an
 * active player with an active membership (or, with no membership row on the
 * team at all, one whose `team_id` is the team).
 */
async function loadRoster(db: SupabaseClient, teamId: string): Promise<RosterMatchCandidate[]> {
  const [members, onTeam] = await Promise.all([
    db.from('player_team_memberships').select('player_id, is_active, jersey_number').eq('team_id', teamId),
    db.from('players').select('id, first_name, last_name, jersey_number, is_active, team_id').eq('team_id', teamId),
  ]);
  if (members.error) throw members.error;
  if (onTeam.error) throw onTeam.error;

  type PlayerRow = { id: string; first_name: string; last_name: string; jersey_number: number | null; is_active: boolean; team_id: string | null };
  type MemberRow = { player_id: string; is_active: boolean; jersey_number: number | null };
  const memberships = new Map<string, MemberRow[]>();
  for (const m of (members.data ?? []) as MemberRow[]) {
    memberships.set(m.player_id, [...(memberships.get(m.player_id) ?? []), m]);
  }

  const players = new Map<string, PlayerRow>();
  for (const p of (onTeam.data ?? []) as PlayerRow[]) players.set(p.id, p);
  const missing = [...memberships.keys()].filter((id) => !players.has(id));
  for (let i = 0; i < missing.length; i += ID_CHUNK) {
    const { data, error } = await db
      .from('players')
      .select('id, first_name, last_name, jersey_number, is_active, team_id')
      .in('id', missing.slice(i, i + ID_CHUNK));
    if (error) throw error;
    for (const p of (data ?? []) as PlayerRow[]) players.set(p.id, p);
  }

  return [...players.values()].map((player) => {
    const rows = memberships.get(player.id) ?? [];
    const active = rows.find((m) => m.is_active);
    const onRoster = rows.length === 0 ? player.team_id === teamId : active !== undefined;
    return {
      playerId: player.id,
      firstName: player.first_name,
      lastName: player.last_name,
      jerseyNumber: active?.jersey_number ?? player.jersey_number,
      isActive: player.is_active && onRoster,
    };
  });
}

function ourSideOf(game: AuthorizedGame): 'home' | 'away' {
  return weAreHome(game.location_type, game.neutral_home_team) ? 'home' : 'away';
}

function targetOf(game: ImportGame): GameResultTarget {
  return { team_id: game.team_id, season_id: game.season_id, league_game_id: game.league_game_id };
}

function failed(
  step: string,
  error: unknown,
  context: { gameId: string; userId: string; teamId?: string },
): ServiceResult<never> {
  console.error(`[games.import] ${step} failed game=${context.gameId} actor=${context.userId}:`, error);
  reportError('games.import', error, {
    gameId: context.gameId,
    userId: context.userId,
    teamId: context.teamId,
    details: { step },
  });
  return serviceError('failed', FAILED);
}

// ---------------------------------------------------------------------------
// Preview

/** Reads the file and offers a roster match for each row; writes nothing. */
export async function previewGameChangerImport(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<GameChangerImportPreview>> {
  const parsed = gameChangerPreviewInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { teamId, gameId, fileText } = parsed.data;

  const loaded = await loadImportableGame(db, actorUserId, teamId, gameId);
  if (!loaded.ok) return loaded.result;
  const { game, imported } = loaded.value;

  const file = parseGameChangerGameExport(fileText);
  if (!file.ok) return serviceError('invalid', file.error);

  let roster: RosterMatchCandidate[];
  try {
    roster = await loadRoster(db, teamId);
  } catch (err) {
    return failed('roster', err, { gameId, userId: actorUserId, teamId });
  }

  return serviceOk({
    game: {
      id: game.id,
      scheduledAt: game.scheduled_at,
      timeZone: game.time_zone,
      opponentName: game.opponent_name,
      ourSide: ourSideOf(game),
      leagueGame: game.league_game_id !== null,
      hasSeason: game.season_id !== null,
      updatedAt: game.updated_at,
      imported,
    },
    parsed: file.export,
    roster,
    suggestions: suggestRosterMatches(file.export.players, roster),
  });
}

// ---------------------------------------------------------------------------
// Commit

/**
 * Imports the file into the game: one call to
 * `import_game_box_score_with_players` adds any new players to the roster and
 * writes the import (replacing an earlier one), both or neither, then the
 * game's league and stats are refreshed.
 */
export async function commitGameChangerImport(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
  deviceId: string,
): Promise<ServiceResult<{ gameId: string }>> {
  const parsed = gameChangerCommitInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { teamId, gameId, fileName, fileText, importId, expectedUpdatedAt, decisions } = parsed.data;
  const context = { gameId, userId: actorUserId, teamId };

  const loaded = await loadImportableGame(db, actorUserId, teamId, gameId);
  if (!loaded.ok) return loaded.result;
  const { game } = loaded.value;
  // Checked again under the row lock by the database; checked here first so a
  // stale commit stops early. Exact strings: the preview sent the row's
  // updated_at as read, microseconds included.
  if (game.updated_at !== expectedUpdatedAt) return serviceError('conflict', STALE_EDIT_MESSAGE);

  const file = parseGameChangerGameExport(fileText);
  if (!file.ok) return serviceError('invalid', file.error);

  const lines = new Set(file.export.players.map((p) => p.line));
  if (decisions.some((d) => !lines.has(d.line))) return serviceError('invalid', 'A match names a row that isn\'t in the file.');
  if (decisions.length !== lines.size) return serviceError('invalid', 'Match every player in the file.');

  let rosterIds: Set<string>;
  try {
    rosterIds = new Set((await loadRoster(db, teamId)).map((c) => c.playerId));
  } catch (err) {
    return failed('roster', err, context);
  }
  if (decisions.some((d) => d.kind === 'existing' && !rosterIds.has(d.playerId))) {
    return serviceError('invalid', "A matched player isn't on this team. Reload and match again.");
  }

  // Pitch counts and catcher innings need a season, so only then is the rule read.
  let rule: PitchComplianceRule | null = null;
  if (game.season_id) {
    try {
      rule = await loadComplianceRule(db, teamId);
    } catch (err) {
      return failed('rule', err, context);
    }
  }

  // One player per row: the schema refuses a repeated player or new id, and a
  // new id that is another row's matched player; held here too, where it counts.
  const playerIdByLine = new Map(decisions.map((d) => [d.line, d.kind === 'existing' ? d.playerId : d.newPlayerId]));
  if (new Set(playerIdByLine.values()).size !== playerIdByLine.size) {
    return serviceError('invalid', 'Each new player needs its own id.');
  }

  const newPlayers = await prepareNewPlayers(db, actorUserId, teamId, decisions);
  if (!newPlayers.ok) return newPlayers;
  const ourSide = ourSideOf(game);
  const events = buildGameChangerImportEvents({
    importId, fileName, ourSide, importedBy: actorUserId, parsed: file.export, playerIdByLine,
  });
  const scores = importScores({ ourSide, ourRuns: file.export.team.runsFor, opponentRuns: file.export.team.runsAgainst });
  const workload = game.season_id
    ? workloadOf(file.export, playerIdByLine, rule)
    : { pitchCounts: [], catcherInnings: [] };

  const { error } = await db.rpc('import_game_box_score_with_players', {
    p_game_id: gameId,
    p_actor: actorUserId,
    p_device_id: deviceId,
    // Exactly as the preview read it: a JS Date would drop the microseconds.
    p_expected_updated_at: expectedUpdatedAt,
    p_events: events.map((e) => ({
      event_type: e.eventType,
      inning: e.inning,
      is_top_of_inning: e.isTopOfInning,
      payload: e.payload,
    })),
    p_home_score: scores.homeScore,
    p_away_score: scores.awayScore,
    p_pitch_counts: workload.pitchCounts,
    p_catcher_innings: workload.catcherInnings,
    p_new_players: newPlayers.data,
  });
  if (error) {
    return ROSTER_HINTS.has((error as { hint?: string }).hint ?? '')
      ? bulkRosterError('commitGameChangerImport', teamId, actorUserId, error, (id) => newPlayers.data.find((row) => row.id === id)?.jersey_number)
      : importError(error, 'commit', context);
  }

  await refreshAfterGameResult(db, gameId, actorUserId, targetOf(game));
  return serviceOk({ gameId });
}

/** The team's pitch compliance rule: its own first, else the system default (as the bullpen planner reads it). */
async function loadComplianceRule(db: SupabaseClient, teamId: string): Promise<PitchComplianceRule | null> {
  const { data, error } = await db
    .from('pitch_compliance_rules')
    .select('*')
    .or(`team_id.eq.${teamId},team_id.is.null`)
    .eq('is_active', true)
    .order('team_id', { ascending: false, nullsFirst: false })
    .limit(1);
  if (error) throw error;
  const row = ((data ?? []) as Array<{
    id: string; team_id: string | null; rule_name: string; max_pitches_per_day: number;
    rest_day_thresholds: Record<string, number>; is_active: boolean; created_at: string;
  }>)[0];
  if (!row) return null;
  return {
    id: row.id,
    teamId: row.team_id ?? undefined,
    ruleName: row.rule_name,
    maxPitchesPerDay: row.max_pitches_per_day,
    restDayThresholds: row.rest_day_thresholds,
    isActive: row.is_active,
    createdAt: row.created_at,
  };
}

/** The refusals of `add_roster_players` a coach can act on, raised through the import. */
const ROSTER_HINTS: ReadonlySet<string> = new Set(['team_not_found', 'jersey_taken', 'save_id_conflict']);

/** The rows matched to a new player, as the database adds them, with the ids the browser made. Writes nothing. */
async function prepareNewPlayers(
  db: SupabaseClient,
  actorUserId: string,
  teamId: string,
  decisions: GameChangerMatchDecision[],
): Promise<ServiceResult<RosterPlayerRow[]>> {
  const players = decisions.flatMap((d) =>
    d.kind === 'new'
      ? [{
          id: d.newPlayerId,
          firstName: d.firstName,
          lastName: d.lastName,
          jerseyNumber: d.jerseyNumber,
          primaryPosition: null,
          bats: null,
          throws: null,
          graduationYear: null,
        }]
      : [],
  );
  if (players.length === 0) return serviceOk([]);
  const prepared = await prepareRosterPlayers(db, actorUserId, { teamId, players });
  return prepared.ok ? serviceOk(prepared.data.rows) : prepared;
}

interface PitchCountRow {
  player_id: string;
  pitch_count: number;
  required_rest_days?: number;
  can_pitch_next_day?: boolean;
}

/** Pitch counts (with the rest the rule asks for, when there is a rule) and outs caught, per player. */
function workloadOf(
  file: GameChangerGameExport,
  playerIdByLine: ReadonlyMap<number, string>,
  rule: PitchComplianceRule | null,
): { pitchCounts: PitchCountRow[]; catcherInnings: Array<{ player_id: string; outs: number }> } {
  const pitchCounts: PitchCountRow[] = [];
  const catcherInnings: Array<{ player_id: string; outs: number }> = [];
  for (const player of file.players) {
    const playerId = playerIdByLine.get(player.line);
    if (!playerId) continue;
    const pitches = player.pitching?.pitches ?? 0;
    if (pitches > 0) {
      if (rule) {
        const restDays = getRequiredRestDays(pitches, rule);
        pitchCounts.push({ player_id: playerId, pitch_count: pitches, required_rest_days: restDays, can_pitch_next_day: restDays === 0 });
      } else {
        pitchCounts.push({ player_id: playerId, pitch_count: pitches });
      }
    }
    const outsCaught = player.fielding?.outsByPosition.C ?? 0;
    if (outsCaught > 0) catcherInnings.push({ player_id: playerId, outs: outsCaught });
  }
  return { pitchCounts, catcherInnings };
}

// ---------------------------------------------------------------------------
// Remove

/**
 * Takes a game's import out (a game_reset; the game is scheduled again and
 * its pitch counts and catcher innings go), then refreshes its league and
 * stats. Allowed on a league game too: the import is the coach's own book.
 */
export async function removeGameImport(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
  deviceId: string,
): Promise<ServiceResult<{ gameId: string }>> {
  const parsed = gameImportRemoveInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { gameId, expectedUpdatedAt } = parsed.data;

  const auth = await authorizeGameCoach(db, actorUserId, gameId);
  if (!auth.ok) return auth;
  const context = { gameId, userId: actorUserId, teamId: auth.data.team_id };

  const { data: row, error: readError } = await db
    .from('games')
    .select('season_id')
    .eq('id', gameId)
    .maybeSingle();
  if (readError || !row) return failed('load', readError ?? { message: 'game row not found' }, context);

  const { error } = await db.rpc('remove_game_import', {
    p_game_id: gameId,
    p_actor: actorUserId,
    p_device_id: deviceId,
    p_expected_updated_at: expectedUpdatedAt,
  });
  if (error) return importError(error, 'remove', context);

  await refreshAfterGameResult(db, gameId, actorUserId, {
    team_id: auth.data.team_id,
    season_id: (row as { season_id: string | null }).season_id,
    league_game_id: auth.data.league_game_id,
  });
  return serviceOk({ gameId });
}

/** Turns an error from `import_game_box_score_with_players` / `remove_game_import` into a result. */
function importError(
  error: unknown,
  step: string,
  context: { gameId: string; userId: string; teamId?: string },
): ServiceResult<never> {
  const { hint, message } = (error ?? {}) as { hint?: string; message?: string };
  if (hint === 'game_changed') return serviceError('conflict', STALE_EDIT_MESSAGE);
  if (hint === 'game_not_importable') return serviceError('conflict', message ?? FAILED);
  if (hint === 'game_not_imported') return serviceError('conflict', NOT_IMPORTED);
  if (hint === 'game_not_found') return serviceError('not_found', 'Game not found.');
  if (hint === 'invalid_import_input') return serviceError('invalid', message ?? 'The import could not be read.');
  const concurrent = concurrentWriteRefusal<never>(error);
  if (concurrent) return concurrent;
  return failed(step, error, context);
}

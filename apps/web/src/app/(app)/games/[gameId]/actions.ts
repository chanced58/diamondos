'use server';

import { withTeamAlert } from '@/lib/team-alert-url';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/stateless-client';
import { createServerClient } from '@/lib/supabase/server';
import {
  weAreHome,
  upsertGameRsvpSchema,
  type UpsertGameRsvpInput,
} from '@baseball/shared';
import { upsertGameRsvp } from '@baseball/database';
// Game finalization + coach authorization live in @/lib/games/finalize so the
// mobile finalize API route shares the exact same logic as endGameAction.
import { finalizeGame } from '@/lib/games/finalize';
import { ensureDefaultOpponentLineup } from '@/lib/games/default-opponent-lineup';
import {
  applyOpponentStartingPitcher,
  loadOpponentPitcherOptions,
  opponentPitcherChoiceFromFormData,
  type OpponentPitcherOption,
} from '@/lib/games/opponent-starting-pitcher';
import { startGameTracking } from '@/lib/games/start-game-tracking';
import { loadTeamFeatures } from '@/lib/features/effective-features';
import { authorizeGameScorer, authorizeGameStart } from '@/lib/services/games/authorize';
import { cancelGame } from '@/lib/services/games/cancel-game';
import { updateGame } from '@/lib/services/games/update-game';
import { gameFormFieldsFromFormData } from '@/lib/services/games/game-form-data';
import { resetGame } from '@/lib/services/games/reset-game';
import { removeGameImport } from '@/lib/services/games/gamechanger-import';
import { revalidateImportedGame } from '@/lib/games/revalidate-imported-game';
import { recalculateScores } from '@/lib/services/games/recalculate-scores';
import { resolveReconciliationConflict } from '@/lib/services/games/resolve-reconciliation-conflict';
import { saveGameNotes, savePlayerGameNotes } from '@/lib/services/games/save-game-notes';
import { gameNotesInputFromFormData } from '@/lib/services/games/game-notes-form-data';
import {
  insertCorrectionEvents,
  replaceGameEvent,
  replayAtBat,
  voidGameEvent,
} from '@/lib/services/game-corrections/corrections';

export async function cancelGameAction(_prevState: string | null | undefined, formData: FormData) {
  const authClient = createServerClient();
  const { data: { user } } = await authClient.auth.getUser();
  if (!user) return 'Not authenticated.';

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );

  const result = await cancelGame(supabase, user.id, {
    gameId: formData.get('gameId'),
    notifyTeam: formData.get('notifyTeam') === 'on',
  });
  if (!result.ok) return result.error;

  redirect(withTeamAlert('/games', result.data));
}

export async function startGameAction(_prevState: string | null | undefined, formData: FormData) {
  const authClient = createServerClient();
  const { data: { user } } = await authClient.auth.getUser();
  if (!user) return 'Not authenticated.';

  const gameId = formData.get('gameId') as string;
  if (!gameId) return 'Missing game ID.';

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );

  // Coaches of the game, or league staff on a league game's home row.
  const result = await authorizeGameStart(supabase, user.id, gameId);
  if (!result.ok) return result.error;
  const game = result.data;

  if (game.status !== 'scheduled' && game.status !== 'in_progress') {
    return 'Game is not in a schedulable state.';
  }

  // TBD opponents must be filled in before scoring can start. The opponent-team
  // auto-create path below would otherwise insert a NULL opponent_teams.name
  // and violate that table's NOT NULL constraint.
  if (!game.opponent_name) {
    return 'Set the opponent on this game before starting it.';
  }

  // Fetch existing events once — used for both the idempotency check and nextSeq.
  // This handles three cases:
  //   1. Normal first start (scheduled, no events) — falls through to insert.
  //   2. Retry where event was inserted but status update failed (scheduled, has
  //      game_start) — redirects to avoid a duplicate event.
  //   3. Stuck in_progress (no active game_start after last reset) — falls through
  //      to insert the missing event.
  const { data: existingEvents } = await supabase
    .from('game_events')
    .select('event_type, sequence_number')
    .eq('game_id', gameId)
    .order('sequence_number');

  const eventList = existingEvents ?? [];
  const types = eventList.map((e) => e.event_type as string);
  const lastResetIdx = types.lastIndexOf('game_reset');
  const activeTypes = lastResetIdx === -1 ? types : types.slice(lastResetIdx + 1);

  if (activeTypes.includes('game_start')) {
    // Active game_start already recorded — redirect without inserting a duplicate.
    redirect(`/games/${gameId}/score`);
  }

  // Require at least one player in the lineup
  const { count } = await supabase
    .from('game_lineups')
    .select('id', { count: 'exact', head: true })
    .eq('game_id', gameId);

  if (!count || count === 0) {
    return 'Set the lineup before starting the game.';
  }

  // A normal game with no opponent order gets a default one; a league game
  // never does (its opponent roster belongs to the league).
  const defaultLineupError = await ensureDefaultOpponentLineup(supabase, { gameId, game, userId: user.id });
  if (defaultLineupError) return defaultLineupError;

  // Get starting pitcher — prefer the player with position 'pitcher'; fall back to first in order.
  // NOTE: starting_position stores the DB enum value ('pitcher'), not the UI abbreviation ('P').
  const { data: lineupRows } = await supabase
    .from('game_lineups')
    .select('player_id, batting_order, starting_position')
    .eq('game_id', gameId)
    .order('batting_order', { ascending: true, nullsFirst: false });

  const startingPitcher = lineupRows?.find((r) => r.starting_position === 'pitcher') ?? lineupRows?.[0];

  // Leadoff hitter — first row in batting order. nullsFirst: false above pushes
  // unordered rows to the end so [0] is the lowest non-null batting_order.
  const ourLeadoff = lineupRows?.find((r) => r.batting_order !== null) ?? null;

  // The opponent's order, for their leadoff. (Their starting pitcher is
  // settled below.)
  const { data: opponentLineupRows } = await supabase
    .from('opponent_game_lineups')
    .select('opponent_player_id, batting_order, starting_position')
    .eq('game_id', gameId)
    .order('batting_order', { ascending: true, nullsFirst: false });

  const opponentLeadoff = opponentLineupRows?.find((r) => r.batting_order !== null) ?? null;

  // Guard against the degenerate case where lineup rows exist but none have
  // an assigned batting order (e.g. a coach who saved only pitchers via the
  // DH-lineup flow in lineup/actions.ts:67-74). Without a leadoff in the
  // GAME_START payload, deriveGameState can't restore currentBatterId on
  // INNING_CHANGE, which is exactly the bug this code was added to prevent.
  if (lineupRows && lineupRows.length > 0 && !ourLeadoff) {
    return 'No batter is assigned to a batting order. Set batting orders on the lineup screen before starting the game.';
  }
  // A pitcher who doesn't bat (the row the start's pitcher pick adds, kept by
  // a start that failed later) is no order of theirs: an untracked opponent
  // with only that row still starts.
  const opponentOrderRows = (opponentLineupRows ?? []).filter(
    (r) => r.batting_order !== null || r.starting_position !== 'pitcher',
  );
  if (opponentOrderRows.length > 0 && !opponentLeadoff) {
    return 'No opponent batter is assigned to a batting order. Set the opponent batting order before starting the game.';
  }

  // Their starting pitcher is required (the start form's pick, else their
  // lineup's P), settled after every check above so a refused start adds no
  // pitcher. Read the game's opponent team again: the default lineup may
  // have just created and linked it.
  const { data: linkedGame, error: linkedGameError } = await supabase
    .from('games')
    .select('opponent_team_id')
    .eq('id', gameId)
    .maybeSingle();
  if (linkedGameError) return `Failed to load the game: ${linkedGameError.message}`;
  const opponentStarter = await applyOpponentStartingPitcher(
    supabase,
    {
      gameId,
      opponentTeamId: (linkedGame?.opponent_team_id as string | null | undefined) ?? null,
      leagueGameId: (game.league_game_id as string | null | undefined) ?? null,
    },
    opponentPitcherChoiceFromFormData(formData),
  );
  if (!opponentStarter.ok) return opponentStarter.error;

  const now = new Date().toISOString();

  // Scorekeeper config flags (default true if not provided), forced off where
  // the team's plan lacks pitch type & location or spray charts.
  const tracking = startGameTracking(formData, await loadTeamFeatures(supabase, game.team_id));

  const nextSeq = (eventList.length > 0
    ? (eventList[eventList.length - 1].sequence_number as number)
    : 0) + 1;

  // Insert GAME_START event BEFORE updating game status so that a failure here
  // leaves the game in its current state and the coach can simply retry.
  const eventPayload = {
      // Home team pitches in the TOP; away team pitches in the BOTTOM.
      // Store both pitchers AND both leadoffs in the correct home/away slots
      // so game-state.deriveGameState can restore currentBatterId on every
      // half-inning transition. Without the leadoffs, replays leave
      // currentBatterId null after INNING_CHANGE and any consumer that reads
      // it (e.g. mobile score.tsx) emits subsequent events without a
      // batterId, which makes per-player batting stats unattributable.
      ...(weAreHome(game.location_type, game.neutral_home_team)
        ? {
            homeLineupPitcherId: startingPitcher?.player_id ?? null,
            awayLineupPitcherId: opponentStarter.opponentPlayerId,
            homeLeadoffBatterId: ourLeadoff?.player_id ?? null,
            awayLeadoffBatterId: opponentLeadoff?.opponent_player_id ?? null,
          }
        : {
            awayLineupPitcherId: startingPitcher?.player_id ?? null,
            homeLineupPitcherId: opponentStarter.opponentPlayerId,
            awayLeadoffBatterId: ourLeadoff?.player_id ?? null,
            homeLeadoffBatterId: opponentLeadoff?.opponent_player_id ?? null,
          }),
      ...tracking,
  };

  if (game.tournament_id) {
    const { error: tournamentStartError } = await supabase.rpc('start_tournament_game', {
      p_game_id: gameId,
      p_user_id: user.id,
      p_payload: eventPayload,
      p_occurred_at: now,
    });
    if (tournamentStartError) {
      return `Failed to start tournament game: ${tournamentStartError.message}`;
    }
    redirect(`/games/${gameId}/score`);
  }

  const { error: eventError } = await supabase.from('game_events').insert({
    id: crypto.randomUUID(),
    game_id: gameId,
    sequence_number: nextSeq,
    event_type: 'game_start',
    inning: 1,
    is_top_of_inning: true,
    payload: eventPayload,
    occurred_at: now,
    created_by: user.id,
    device_id: 'web',
  });

  if (eventError) return `Failed to record game start: ${eventError.message}`;

  // Update status only after the event is persisted; the extra status condition
  // makes this a no-op if a concurrent request already moved the game forward.
  const { error: updateError } = await supabase
    .from('games')
    .update({ status: 'in_progress', started_at: now, updated_at: now })
    .eq('id', gameId)
    .in('status', ['scheduled', 'in_progress']);

  if (updateError) return `Failed to start game: ${updateError.message}`;

  redirect(`/games/${gameId}/score`);
}

/**
 * The Start scoring form's "their starting pitcher" choices (League Games,
 * whose list doesn't load rosters): their players this game may pick and the
 * one their lineup marks P. Same authorization as starting the game.
 */
export async function loadOpponentPitcherOptionsAction(
  gameId: string,
): Promise<{ options: OpponentPitcherOption[]; selectedId: string | null; isLeagueGame: boolean } | { error: string }> {
  const authClient = createServerClient();
  const { data: { user } } = await authClient.auth.getUser();
  if (!user) return { error: 'Not authenticated.' };

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );
  const result = await authorizeGameStart(supabase, user.id, gameId);
  if (!result.ok) return { error: result.error };
  const leagueGameId = (result.data.league_game_id as string | null | undefined) ?? null;
  const choices = await loadOpponentPitcherOptions(supabase, {
    gameId,
    opponentTeamId: (result.data.opponent_team_id as string | null | undefined) ?? null,
    leagueGameId,
  });
  return { ...choices, isLeagueGame: leagueGameId !== null };
}

export async function updateGameAction(
  _prevState: string | null | undefined,
  formData: FormData,
): Promise<string | null> {
  const authClient = createServerClient();
  const { data: { user } } = await authClient.auth.getUser();
  if (!user) return 'Not authenticated.';

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );

  const result = await updateGame(supabase, user.id, {
    gameId: formData.get('gameId'),
    notifyTeam: formData.get('notifyTeam') === 'on',
    ...gameFormFieldsFromFormData(formData),
  });
  if (!result.ok) return result.error;
  redirect(withTeamAlert(`/games/${result.data.gameId}`, result.data));
}

export async function resetGameAction(
  _prevState: string | null | undefined,
  formData: FormData,
): Promise<string | null> {
  const authClient = createServerClient();
  const { data: { user } } = await authClient.auth.getUser();
  if (!user) return 'Not authenticated.';

  const gameId = formData.get('gameId') as string;
  if (!gameId) return 'Missing game ID.';

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );

  const result = await resetGame(supabase, user.id, { gameId }, 'web');
  if (!result.ok) return result.error;
  redirect(`/games/${gameId}`);
}

/** Takes a game's GameChanger import out (the game is scheduled again). Same rights as importing. */
export async function removeGameImportAction(input: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
  const authClient = createServerClient();
  const { data: { user } } = await authClient.auth.getUser();
  if (!user) return { ok: false, error: 'Not authenticated.' };

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );

  const result = await removeGameImport(supabase, user.id, input, 'web');
  if (!result.ok) return { ok: false, error: result.error };
  revalidateImportedGame(result.data.gameId);
  return { ok: true };
}

export async function saveGameNotesAction(
  _prevState: string | null | undefined,
  formData: FormData,
): Promise<string | null> {
  const authClient = createServerClient();
  const { data: { user } } = await authClient.auth.getUser();
  if (!user) return 'Not authenticated — please log in again.';

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );

  const result = await saveGameNotes(supabase, user.id, gameNotesInputFromFormData(formData));
  if (!result.ok) return result.error;
  return 'saved';
}

export async function savePlayerGameNotesAction(
  _prevState: string | null | undefined,
  formData: FormData,
): Promise<string | null> {
  const authClient = createServerClient();
  const { data: { user } } = await authClient.auth.getUser();
  if (!user) return 'Not authenticated — please log in again.';

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );

  const result = await savePlayerGameNotes(supabase, user.id, {
    gameId: formData.get('gameId'),
    playerId: formData.get('playerId'),
    playerNotes: String(formData.get('player_notes') ?? ''),
  });
  if (!result.ok) return result.error;
  return 'saved';
}

/**
 * A player (or a linked parent, on behalf of their child) sets their game
 * RSVP. Uses the cookie-scoped client rather than the service role so RLS —
 * not this action — enforces the self/parent-link and same-team checks.
 */
export async function rsvpToGameAction(
  input: UpsertGameRsvpInput,
): Promise<{ error?: string }> {
  const parsed = upsertGameRsvpSchema.safeParse(input);
  if (!parsed.success) return { error: 'Invalid RSVP.' };

  const authClient = createServerClient();
  const { data: { user } } = await authClient.auth.getUser();
  if (!user) return { error: 'Not authenticated.' };

  try {
    await upsertGameRsvp(authClient, {
      gameId: parsed.data.gameId,
      playerId: parsed.data.playerId,
      status: parsed.data.status,
      // Pass through unchanged (including undefined) — upsertGameRsvp only
      // touches the stored note when the caller explicitly provides one, so
      // an omitted note on a status-only update must not clear it.
      note: parsed.data.note,
      respondedBy: user.id,
    });
  } catch (err) {
    // upsertGameRsvp re-throws the raw Postgrest error object on failure (not
    // an Error instance), so it's logged here for debugging and never
    // forwarded to the client — it may describe an RLS denial or constraint
    // violation we don't want to leak details of.
    console.error('rsvpToGameAction failed', {
      gameId: parsed.data.gameId,
      playerId: parsed.data.playerId,
      err,
    });
    return { error: 'Failed to save RSVP. Please try again.' };
  }

  revalidatePath(`/games/${parsed.data.gameId}`);
  return {};
}

export async function endGameAction(_prevState: string | null | undefined, formData: FormData) {
  const authClient = createServerClient();
  const { data: { user } } = await authClient.auth.getUser();
  if (!user) return 'Not authenticated.';

  const gameId = formData.get('gameId') as string;
  if (!gameId) return 'Missing game ID.';

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );

  // Coaches of the game, or league staff on a league game's home row (the
  // book they may start, so they must be able to end it).
  const result = await authorizeGameScorer(supabase, user.id, gameId);
  if (!result.ok) return result.error;

  const finalized = await finalizeGame(supabase, {
    gameId,
    userId: user.id,
    // Client-sent scores are preserved on the game_end event payload (what
    // the coach saw when ending); the games row uses event-derived finals.
    clientHomeScore: parseInt(formData.get('homeScore') as string, 10) || 0,
    clientAwayScore: parseInt(formData.get('awayScore') as string, 10) || 0,
    inning: parseInt(formData.get('inning') as string, 10) || 1,
    isTopOfInning: formData.get('isTopOfInning') === 'true',
    deviceId: 'web',
  });
  if ('error' in finalized) return finalized.error;

  revalidatePath(`/dashboard`);
  // League staff have no seat on the team, so the game page is closed to them.
  redirect(result.data.asLeagueStaff ? '/league/admin/games' : `/games/${gameId}`);
}

export async function recalculateScoresAction(
  _prevState: string | null | undefined,
  formData: FormData,
): Promise<string | null> {
  const authClient = createServerClient();
  const { data: { user } } = await authClient.auth.getUser();
  if (!user) return 'Not authenticated.';

  const gameId = formData.get('gameId') as string;
  if (!gameId) return 'Missing game ID.';

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );

  const result = await recalculateScores(supabase, user.id, { gameId });
  if (!result.ok) return result.error;

  revalidatePath(`/games/${gameId}`);
  revalidatePath(`/games/${gameId}/stats`);
  revalidatePath(`/games/${gameId}/history`);
  revalidatePath(`/dashboard`);
  redirect(`/games/${gameId}`);
}

// ── Play-by-play corrections ────────────────────────────────────────────────
// Each appends to the immutable log through lib/services/game-corrections,
// shared with the mobile app's /api/m/v1 correction routes.

function parseJson(raw: FormDataEntryValue | null, fallback: unknown): unknown {
  try {
    return JSON.parse((raw as string | null) || JSON.stringify(fallback));
  } catch {
    return undefined;
  }
}

async function runCorrection(
  gameId: string,
  run: (db: SupabaseClient, userId: string) => Promise<{ ok: true } | { ok: false; error: string }>,
): Promise<string | null> {
  const authClient = createServerClient();
  const { data: { user } } = await authClient.auth.getUser();
  if (!user) return 'Not authenticated.';

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );

  const result = await run(supabase, user.id);
  if (!result.ok) return result.error;

  revalidatePath(`/games/${gameId}/history`);
  return null;
}

export async function voidEventAction(
  _prevState: string | null | undefined,
  formData: FormData,
): Promise<string | null> {
  const gameId = formData.get('gameId') as string;
  return runCorrection(gameId, (db, userId) =>
    voidGameEvent(db, userId, { gameId, eventId: formData.get('eventId') }, 'web'),
  );
}

export async function insertCorrectionEventAction(
  _prevState: string | null | undefined,
  formData: FormData,
): Promise<string | null> {
  const gameId = formData.get('gameId') as string;
  const payload = parseJson(formData.get('payload'), {});
  if (payload === undefined) return 'Invalid payload JSON.';
  return runCorrection(gameId, (db, userId) =>
    insertCorrectionEvents(db, userId, {
      gameId,
      events: [{
        eventType: formData.get('eventType'),
        inning: Number(formData.get('inning')),
        isTopOfInning: formData.get('isTopOfInning') === 'true',
        payload,
      }],
    }, 'web'),
  );
}

export async function insertCorrectionEventsBatchAction(
  _prevState: string | null | undefined,
  formData: FormData,
): Promise<string | null> {
  const gameId = formData.get('gameId') as string;
  const events = parseJson(formData.get('events'), []);
  if (events === undefined) return 'Invalid events JSON.';
  return runCorrection(gameId, (db, userId) => insertCorrectionEvents(db, userId, { gameId, events }, 'web'));
}

export async function replaceEventAction(
  _prevState: string | null | undefined,
  formData: FormData,
): Promise<string | null> {
  const gameId = formData.get('gameId') as string;
  const payload = parseJson(formData.get('payload'), {});
  if (payload === undefined) return 'Invalid payload JSON.';
  return runCorrection(gameId, (db, userId) =>
    replaceGameEvent(db, userId, {
      gameId,
      eventId: formData.get('eventId'),
      eventType: formData.get('eventType'),
      payload,
    }, 'web'),
  );
}

export async function replayAtBatAction(
  _prevState: string | null | undefined,
  formData: FormData,
): Promise<string | null> {
  const gameId = formData.get('gameId') as string;
  const voidEventIds = parseJson(formData.get('voidEventIds'), []);
  const newEvents = parseJson(formData.get('newEvents'), []);
  if (voidEventIds === undefined || newEvents === undefined) return 'Invalid JSON.';
  return runCorrection(gameId, (db, userId) =>
    replayAtBat(db, userId, {
      gameId,
      voidEventIds,
      newEvents,
      inning: Number(formData.get('inning')),
      isTopOfInning: formData.get('isTopOfInning') === 'true',
      insertAfterSequence: Number(formData.get('insertAfterSequence')),
    }, 'web'),
  );
}

/**
 * Dual scorekeeper: the settler decides one reconciliation conflict — the
 * away log's value or the canonical home value, both recorded as a decision.
 * Overrides are recorded on the reconciliation row — they annotate the
 * record and the displayed final line; they do not mutate the immutable
 * game_events log. Returns null on success or an error string.
 */
export async function resolveReconciliationConflictAction(
  _prevState: string | null | undefined,
  formData: FormData,
): Promise<string | null> {
  const authClient = createServerClient();
  const { data: { user } } = await authClient.auth.getUser();
  if (!user) return 'Not authenticated.';

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );

  const result = await resolveReconciliationConflict(supabase, user.id, {
    reconciliationId: formData.get('reconciliationId'),
    conflictKey: formData.get('conflictKey'),
    useAwayValue: formData.get('useAwayValue') === 'true',
  });
  if (!result.ok) return result.error;

  revalidatePath(`/games/${result.data.homeGameId}`);
  return null;
}

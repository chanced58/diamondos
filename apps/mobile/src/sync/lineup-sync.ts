import { Q } from '@nozbe/watermelondb';
import { decideLineupPush, resolveBattingOrderCollisions, initialBattingOrderSlots, type EventType } from '@baseball/shared';
import type { Database } from '@nozbe/watermelondb';
import type { GameLineup } from '../db/models/GameLineup';
import type { GameEvent } from '../db/models/GameEvent';
import type { getSupabaseClient } from '../lib/supabase';

type SupabaseClient = ReturnType<typeof getSupabaseClient>;

/**
 * game_lineups sync helpers.
 *
 * Unlike game_events (immutable, append-only), lineups are mutable, so the
 * push is a per-game whole-lineup replace guarded by decideLineupPush from
 * @baseball/shared: the device wins while the game is in progress; otherwise
 * last write wins by timestamp. Skipped (server-wins) games are converged
 * after the sync cycle by applyServerLineupSnapshot.
 */

// The DB check constraint caps batting_order at 30 regardless of league
// settings; the collision renumberer must never exceed it.
const DB_BATTING_ORDER_CAP = 30;

export interface DirtyLineupState {
  /** Games whose local lineup has unsynced creates/updates/deletes. */
  dirtyGameIds: Set<string>;
  /** Per dirty game: max local updated_at (Unix ms) across its dirty rows. */
  localEditedAtMsByGame: Map<string, number>;
}

/**
 * Collect the games with unsynced local lineup changes. Uses raw SQL because
 * normal WatermelonDB queries hide soft-deleted rows (_status='deleted'), and
 * a removed lineup slot must still mark its game dirty so the deletion is
 * pushed as part of the replace.
 */
export async function getDirtyLineupState(database: Database): Promise<DirtyLineupState> {
  const rows = (await database
    .get<GameLineup>('game_lineups')
    .query(
      Q.unsafeSqlQuery(
        "select game_remote_id, updated_at from game_lineups where _status is not 'synced'",
      ),
    )
    .unsafeFetchRaw()) as Array<{ game_remote_id: string; updated_at: number }>;

  const dirtyGameIds = new Set<string>();
  const localEditedAtMsByGame = new Map<string, number>();
  for (const row of rows) {
    dirtyGameIds.add(row.game_remote_id);
    const prev = localEditedAtMsByGame.get(row.game_remote_id) ?? 0;
    localEditedAtMsByGame.set(row.game_remote_id, Math.max(prev, row.updated_at ?? 0));
  }
  return { dirtyGameIds, localEditedAtMsByGame };
}

/**
 * WatermelonDB ids of the unsynced `game_lineups` rows (created, updated or
 * deleted) of the given games: the rows a push holds back, via
 * `experimentalRejectedIds`, for a game whose events the server refused.
 */
export async function getDirtyLineupRowIds(database: Database, gameRemoteIds: readonly string[]): Promise<string[]> {
  if (gameRemoteIds.length === 0) return [];
  const rows = (await database
    .get<GameLineup>('game_lineups')
    .query(
      Q.unsafeSqlQuery(
        `select id from game_lineups where _status is not 'synced' and game_remote_id in (${gameRemoteIds.map(() => '?').join(', ')})`,
        [...gameRemoteIds],
      ),
    )
    .unsafeFetchRaw()) as Array<{ id: string }>;
  return rows.map((row) => row.id);
}

/**
 * Push one game's lineup to the server as an atomic whole-lineup replace
 * (fn_replace_game_lineup RPC — delete + insert in one transaction), or skip
 * if the conflict policy says the server version wins. Throws on any server
 * error so WatermelonDB keeps the local rows unsynced and retries next cycle.
 *
 * Two safety guards beyond the LWW/mobile-wins decision:
 *  - Never-hydrated guard: if the server has rows but this device has never
 *    pulled any of them (no synced local rows), a replace would blow away a
 *    lineup the device has never seen — e.g. Add Batter used offline right
 *    after install. Skip instead; the snapshot fallback hydrates the mirror
 *    (preserving the dirty rows) and the next cycle pushes the merged set.
 *  - Collision renumbering: duplicate batting orders in the local set would
 *    make the replace fail every cycle, poisoning the push. Dirty rows lose
 *    their slot and move to the end of the order (see
 *    resolveBattingOrderCollisions).
 *
 *  - Withheld guests: rows for a guest player the server still lacks (its
 *    push failed this cycle) are left out, so one guest can't fail the
 *    whole lineup on its foreign key. They stay dirty and are re-stamped
 *    just after the lineup the server now holds (its own updated_at, not
 *    the device clock, which may run behind), so the next cycle's
 *    last-write-wins check still sends them with the rest. A tournament
 *    lineup is never sent short a guest: it freezes when the game starts.
 *
 * Returns 'pushed' or 'skipped'.
 */
export async function pushLineupsForGame(
  supabase: SupabaseClient,
  database: Database,
  gameRemoteId: string,
  localEditedAtMs: number,
  withheldPlayerIds: ReadonlySet<string> = new Set(),
): Promise<'pushed' | 'skipped'> {
  const [gameResult, serverMaxResult] = await Promise.all([
    supabase.from('games').select('status, tournament_id').eq('id', gameRemoteId).maybeSingle(),
    supabase
      .from('game_lineups')
      .select('updated_at')
      .eq('game_id', gameRemoteId)
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  if (gameResult.error) throw gameResult.error;
  if (serverMaxResult.error) throw serverMaxResult.error;

  // Game gone from the server (deleted on web, or hidden from this user).
  // Treat as server-wins: the snapshot fallback will clear the local rows.
  if (!gameResult.data) return 'skipped';
  // Started tournament lineups are append-only projections of accepted events.
  if (gameResult.data.tournament_id && gameResult.data.status !== 'scheduled') return 'skipped';

  const serverMaxUpdatedAtMs = serverMaxResult.data
    ? new Date(serverMaxResult.data.updated_at).getTime()
    : null;

  // The device's full current row set — not just the changed rows — because
  // the push replaces the game's entire lineup. Soft-deleted rows are
  // correctly absent from this query, which is how removals propagate.
  let localRows = await database
    .get<GameLineup>('game_lineups')
    .query(Q.where('game_remote_id', gameRemoteId))
    .fetch();
  if (gameResult.data.tournament_id) {
    const events = await database.get<GameEvent>('game_events').query(Q.where('game_remote_id', gameRemoteId)).fetch();
    const initial = initialBattingOrderSlots(localRows.map((row) => ({
      playerId: row.playerRemoteId, battingOrder: row.battingOrder ?? 0, row,
    })), events.map((event) => ({ id: event.remoteId, eventType: event.eventType as EventType, payload: event.payload })));
    localRows = initial.map((entry) => entry.row);
  }

  // Hydration must be checked against ALL rows including soft-deleted ones
  // (raw SQL — normal queries hide _status='deleted'): a coach clearing a
  // previously synced lineup leaves only deleted rows, and that is a
  // legitimate edit to push, not a never-hydrated mirror.
  const hydratedRows = (await database
    .get<GameLineup>('game_lineups')
    .query(
      Q.unsafeSqlQuery(
        "select id from game_lineups where game_remote_id = ? and (synced_at is not null or _status is 'synced') limit 1",
        [gameRemoteId],
      ),
    )
    .unsafeFetchRaw()) as Array<{ id: string }>;
  if (serverMaxUpdatedAtMs !== null && hydratedRows.length === 0) return 'skipped';

  const decision = decideLineupPush({
    gameStatus: gameResult.data.status,
    serverMaxUpdatedAtMs,
    localEditedAtMs,
  });
  if (decision === 'skip') return 'skipped';

  const adjustments = resolveBattingOrderCollisions(
    localRows.map((row) => ({
      id: row.id,
      battingOrder: row.battingOrder ?? null,
      isDirty: row.syncStatus !== 'synced',
      updatedAtMs: row.updatedAt,
    })),
    DB_BATTING_ORDER_CAP,
  );
  if (adjustments.size > 0) {
    // Persist the renumbering locally so the mirror matches what we insert.
    await database.write(async () => {
      for (const row of localRows) {
        if (!adjustments.has(row.id)) continue;
        await row.update((r) => {
          r.battingOrder = adjustments.get(row.id) ?? undefined;
        });
      }
    });
  }

  // Atomic replace: fn_replace_game_lineup deletes and inserts in one
  // transaction server-side, so a failure can never strand an empty lineup.
  const { pushed: rowsToPush, withheld } = lineupRowsToPush(localRows, withheldPlayerIds);
  if (withheld.length > 0 && gameResult.data.tournament_id) {
    throw new Error('tournament lineup waits until its guest players reach the server');
  }
  // Never replace a lineup with nothing because every player in it is waiting.
  if (rowsToPush.length === 0 && withheld.length > 0) {
    throw new Error('every player in this lineup is a guest not yet on the server');
  }
  const { error: replaceError } = await supabase.rpc('fn_replace_game_lineup', {
    p_game_id: gameRemoteId,
    p_rows: rowsToPush.map((row) => {
      const battingOrder = adjustments.has(row.id)
        ? adjustments.get(row.id)
        : row.battingOrder ?? null;
      return {
        id: row.remoteId,
        player_id: row.playerRemoteId,
        batting_order: battingOrder ?? null,
        starting_position: row.startingPosition ?? null,
        is_starter: row.isStarter,
        is_guest: row.isGuest,
        guest_display_name: row.guestDisplayName ?? null,
        count_toward_stats: row.countTowardStats,
      };
    }),
  });
  if (replaceError) throw replaceError;
  if (withheld.length > 0) {
    const { data: written, error: writtenError } = await supabase
      .from('game_lineups')
      .select('updated_at')
      .eq('game_id', gameRemoteId)
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (writtenError) throw writtenError;
    const editedAt = stampAfterServer(written ? new Date(written.updated_at).getTime() : null, Date.now());
    await database.write(async () => {
      for (const row of withheld) {
        await row.update((r) => {
          r.updatedAt = editedAt;
        });
      }
    });
  }
  return 'pushed';
}

/**
 * When to stamp withheld rows so they read as edited after the lineup the
 * server holds: the device clock, unless it is not past the server's write.
 */
export function stampAfterServer(serverWrittenAtMs: number | null, deviceNowMs: number): number {
  if (serverWrittenAtMs === null || Number.isNaN(serverWrittenAtMs)) return deviceNowMs;
  return Math.max(deviceNowMs, serverWrittenAtMs + 1);
}

/** Games among `gameIds` whose local lineup has a player in `withheldPlayerIds`. */
export function gamesWithWithheldPlayers(
  rows: readonly { gameRemoteId: string; playerRemoteId: string }[],
  gameIds: ReadonlySet<string>,
  withheldPlayerIds: ReadonlySet<string>,
): Set<string> {
  const waiting = new Set<string>();
  for (const row of rows) {
    if (gameIds.has(row.gameRemoteId) && withheldPlayerIds.has(row.playerRemoteId)) {
      waiting.add(row.gameRemoteId);
    }
  }
  return waiting;
}

/** {@link gamesWithWithheldPlayers} over the device's lineup rows. */
export async function gamesWaitingOnGuests(
  database: Database,
  gameIds: ReadonlySet<string>,
  withheldPlayerIds: ReadonlySet<string>,
): Promise<Set<string>> {
  if (gameIds.size === 0 || withheldPlayerIds.size === 0) return new Set();
  const rows = await database
    .get<GameLineup>('game_lineups')
    .query(
      Q.where('game_remote_id', Q.oneOf([...gameIds])),
      Q.where('player_remote_id', Q.oneOf([...withheldPlayerIds])),
    )
    .fetch();
  return gamesWithWithheldPlayers(rows, gameIds, withheldPlayerIds);
}

/**
 * Split a game's local lineup into the rows to send and the rows withheld
 * because their player is a guest the server doesn't have yet.
 */
export function lineupRowsToPush<T extends { playerRemoteId: string }>(
  rows: readonly T[],
  withheldPlayerIds: ReadonlySet<string>,
): { pushed: T[]; withheld: T[] } {
  const pushed: T[] = [];
  const withheld: T[] = [];
  for (const row of rows) {
    if (withheldPlayerIds.has(row.playerRemoteId)) withheld.push(row);
    else pushed.push(row);
  }
  return { pushed, withheld };
}

/**
 * Converge a skipped (server-wins) game: replace the device's synced rows
 * with the server's while PRESERVING locally-dirty rows (unsynced edits made
 * mid-cycle, or rows the never-hydrated guard deferred) — those push on the
 * next cycle against the now-hydrated mirror. Applied rows are stamped
 * _status='synced' directly so this hydration never echoes back to the
 * server as a fresh local edit.
 */
export async function applyServerLineupSnapshot(
  database: Database,
  supabase: SupabaseClient,
  gameRemoteId: string,
): Promise<void> {
  const { data: serverRows, error } = await supabase
    .from('game_lineups')
    .select('*')
    .eq('game_id', gameRemoteId);
  if (error) throw error;

  const collection = database.get<GameLineup>('game_lineups');
  const localRows = await collection.query(Q.where('game_remote_id', gameRemoteId)).fetch();
  const localById = new Map(localRows.map((row) => [row.id, row]));
  const serverIds = new Set((serverRows ?? []).map((row) => row.id));

  await database.write(async () => {
    const batch: Array<GameLineup> = [];
    for (const row of localRows) {
      if (serverIds.has(row.id)) continue;
      if (row.syncStatus !== 'synced') continue; // dirty mid-cycle edit — keep
      if (row.syncedAt == null) {
        // Device-authored row the cycle marked "synced" without it ever
        // reaching the server (the never-hydrated guard deferred its game's
        // push). Re-mark it dirty so the next cycle pushes the merged set.
        batch.push(
          row.prepareUpdate((r) => {
            r._raw._status = 'created';
          }),
        );
        continue;
      }
      batch.push(row.prepareDestroyPermanently());
    }
    for (const server of serverRows ?? []) {
      const existing = localById.get(server.id);
      if (existing && existing.syncStatus !== 'synced') continue; // keep local edit
      const apply = (r: GameLineup) => {
        r.remoteId = server.id;
        r.gameRemoteId = server.game_id;
        r.playerRemoteId = server.player_id;
        r.battingOrder = server.batting_order ?? undefined;
        r.startingPosition = server.starting_position ?? undefined;
        r.isStarter = server.is_starter;
        r.isGuest = server.is_guest;
        r.guestDisplayName = server.guest_display_name ?? undefined;
        r.countTowardStats = server.count_toward_stats;
        r.updatedAt = new Date(server.updated_at).getTime();
        r.syncedAt = Date.now();
        // Raw escape hatch: mark the row clean so hydration doesn't get
        // pushed back to the server as if the coach had edited it.
        r._raw._status = 'synced';
        r._raw._changed = '';
      };
      if (existing) {
        batch.push(existing.prepareUpdate(apply));
      } else {
        batch.push(
          collection.prepareCreate((r) => {
            r._raw.id = server.id;
            apply(r);
          }),
        );
      }
    }
    await database.batch(...batch);
  });
}

import { Q } from '@nozbe/watermelondb';
import { synchronize, type SyncPullArgs, type SyncPushArgs } from '@nozbe/watermelondb/sync';
import {
  computeLineupDeletes,
  isFinishedBook,
  PlayerPosition,
  TOURNAMENT_SCORING_RULES_VERSION,
} from '@baseball/shared';
import { database } from '../db';
import type { Channel } from '../db/models/Channel';
import type { Game } from '../db/models/Game';
import type { GameEvent } from '../db/models/GameEvent';
import type { GameLineup } from '../db/models/GameLineup';
import {
  leaguePlayerRecordId,
  parseLeaguePlayerRecordId,
  type LeaguePlayer,
} from '../db/models/LeaguePlayer';
import type { Message } from '../db/models/Message';
import type { OpponentGameLineup } from '../db/models/OpponentGameLineup';
import type { OpponentPlayer } from '../db/models/OpponentPlayer';
import type { Player } from '../db/models/Player';
import { getSupabaseClient } from '../lib/supabase';
import type { Database as RemoteDatabase, Json } from '@baseball/database';
import { pushTournamentEventQueue, reconcilePendingSequences, type TournamentSyncRejection } from './tournament-event-sync';
import { pushEventsHoldingClockAhead, type ClockHeldEvent } from './clock-hold';
import { EMPTY_CHANNEL_BACKFILL, loadChannelBackfill } from './channel-backfill';
import { deletedMessagesSince, splitDeletedMessages } from './message-deletions';
import { pushOpponentPlayers } from './opponent-player-push';
import { guestRows, pushGuestPlayers } from './guest-player-push';
import { describeSyncError } from './sync-error';
import { activeLifecycleEvents, LIFECYCLE_EVENT_TYPES } from './lifecycle-events';
import { pushEventsIsolatingRefusedGames } from './refused-game-push';
import { reportClientError } from '../lib/error-report';
import {
  EMPTY_TEAM_BACKFILL,
  fetchAllPages,
  fetchAllByParentIds,
  KNOWN_TEAMS_KEY,
  loadTeamBackfill,
  mergeRowsById,
  notifyTeamMembershipChange,
  parseKnownTeamIds,
  planTeamBackfill,
  type BackfillClient,
  type BackfillQuery,
} from './team-backfill';

type GameEventInsert = RemoteDatabase['public']['Tables']['game_events']['Insert'];
const TOURNAMENT_REJECTIONS_KEY = 'sync.tournamentRejections';
const CLOCK_HELD_EVENTS_KEY = 'sync.clockHeldEvents';
const IMPORT_HELD_GAMES_KEY = 'sync.importHeldGames';

export interface ImportHeldGame {
  gameId: string;
  eventCount: number;
}

/**
 * Games whose plays the last push held because the server refuses plays for
 * a game imported from GameChanger (import-hold.ts). Rewritten by every push,
 * so it lists exactly what is still waiting; the plays stay unsynced and
 * upload once a coach removes the import.
 */
export async function getImportHeldGames(): Promise<ImportHeldGame[]> {
  try {
    const raw = await database.localStorage.get<string>(IMPORT_HELD_GAMES_KEY);
    if (!raw) return [];
    const records: unknown = JSON.parse(raw);
    if (!Array.isArray(records) || !records.every((record) => record &&
      typeof record.gameId === 'string' && typeof record.eventCount === 'number')) {
      throw new Error('Invalid import-held game register');
    }
    return records as ImportHeldGame[];
  } catch (error) {
    console.warn('sync: import-held game register is unreadable; the next push rebuilds it', error);
    return [];
  }
}

async function recordImportHeldGames(held: readonly ImportHeldGame[]): Promise<void> {
  if (held.length > 0) {
    console.warn(`sync: holding plays of ${held.length} game(s) imported from GameChanger`);
  }
  try {
    await database.localStorage.set(IMPORT_HELD_GAMES_KEY, JSON.stringify(held));
  } catch (err) {
    console.warn('sync: could not record import-held games', err);
  }
}

/**
 * Events the last push held back because the server refused them for a fast
 * device clock (see clock-hold.ts). Rewritten by every push that reaches the
 * event upload, so it lists exactly what is still waiting.
 */
export async function getClockHeldEvents(): Promise<ClockHeldEvent[]> {
  try {
    const raw = await database.localStorage.get<string>(CLOCK_HELD_EVENTS_KEY);
    if (!raw) return [];
    const records: unknown = JSON.parse(raw);
    if (!Array.isArray(records) || !records.every((record) => record &&
      typeof record.gameId === 'string' && typeof record.eventId === 'string')) {
      throw new Error('Invalid clock-held event register');
    }
    return records as ClockHeldEvent[];
  } catch (error) {
    console.warn('sync: clock-held event register is unreadable; the next push rebuilds it', error);
    return [];
  }
}

export async function getTournamentSyncRejections(): Promise<TournamentSyncRejection[]> {
  try {
    const raw = await database.localStorage.get<string>(TOURNAMENT_REJECTIONS_KEY);
    if (!raw) return [];
    const records: unknown = JSON.parse(raw);
    if (!Array.isArray(records) || !records.every((record) => record &&
      typeof record.gameId === 'string' && typeof record.eventId === 'string' &&
      typeof record.eventType === 'string' && Number.isInteger(record.sequenceNumber) &&
      typeof record.code === 'string' && typeof record.reason === 'string')) {
      throw new Error('Invalid tournament rejection register');
    }
    return records as TournamentSyncRejection[];
  } catch (error) {
    console.warn('sync: tournament rejection register is unreadable; queued events will be revalidated on sync', error);
    return [];
  }
}
import {
  applyServerLineupSnapshot,
  gamesWaitingOnGuests,
  getDirtyLineupRowIds,
  getDirtyLineupState,
  pushLineupsForGame,
} from './lineup-sync';
import {
  computeCascadeDeletions,
  computeDeletions,
  computeGameDeletion,
  computeTableDeletion,
  orphanedWriteGameIds,
} from './reconcile-deletions';
import { offlineMessageRow, pushMessagesHoldingRefused } from './message-push';
import { findDeletedGames, findGamesMissingOnServer } from './missing-games';
import { dropRowsBeingDeleted } from './pull-changes-filter';


/**
 * Safely parse a payload stored as JSON in WatermelonDB. If the column is
 * corrupt (should not happen on records this client created, but may
 * happen for records pulled from a malformed server row or hand-edited
 * local DB), we return null so the caller can skip that row rather than
 * abort the whole sync.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function safeParsePayload(raw: string): any {
  try {
    return JSON.parse(raw);
  } catch (err) {
    console.warn('sync: skipping event with unparseable payload', err);
    return null;
  }
}

/**
 * Dead-letter register for game events that can never be pushed.
 *
 * A payload that fails JSON.parse fails deterministically — retrying cannot
 * help. Previously the sync cycle threw on these so WatermelonDB would leave
 * them unsynced, but that made a single corrupt row a poison pill: every
 * cycle re-read it, threw, and retried forever. Worse, failing the cycle also
 * kept every *healthy* event in the same batch unsynced, so the queue could
 * never drain and the scorer got an endless "Sync failed" toast.
 *
 * Instead we record the offenders here and let the cycle succeed. The rows
 * stay in the local database for inspection — nothing is deleted — they are
 * simply no longer retried. Read with `getQuarantinedEventIds()`.
 */
const QUARANTINED_EVENTS_KEY = 'sync.quarantinedEventIds';
const QUARANTINE_CAP = 200;

export async function getQuarantinedEventIds(): Promise<string[]> {
  try {
    const raw = await database.localStorage.get<string>(QUARANTINED_EVENTS_KEY);
    return raw ? (JSON.parse(raw) as string[]) : [];
  } catch (err) {
    // The dropped ids are the exact data this register exists to preserve,
    // so losing them has to be visible rather than silently starting over.
    console.warn(
      `sync: quarantine register at ${QUARANTINED_EVENTS_KEY} is unreadable; starting empty`,
      err,
    );
    return [];
  }
}

async function quarantineEventIds(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  try {
    const existing = await getQuarantinedEventIds();
    // Keep the most recent offenders; this is a diagnostic register, not a
    // queue, so an unbounded list would grow forever on a wedged device.
    const merged = [...new Set([...existing, ...ids])].slice(-QUARANTINE_CAP);
    await database.localStorage.set(QUARANTINED_EVENTS_KEY, JSON.stringify(merged));
  } catch (err) {
    console.warn('sync: could not persist quarantined event ids', err);
  }
}

// Games whose events the last push had refused under RLS. Lifecycle
// reconciliation leaves them alone (as it does clock-held games), so a game
// is never started or finalized while some of its events can't reach the
// server. Replaced on every push of regular events; in memory only.
let refusedLifecycleGames = new Set<string>();

// Games already reported as refused this session: the refusal repeats every
// cycle, and one ErrorLog row per game is enough to find it.
const reportedRefusedGames = new Set<string>();

function reportRefusedGameOnce(gameId: string, eventCount: number, reason: 'refused' | 'missing' = 'refused'): void {
  console.warn(reason === 'missing'
    ? `sync: game ${gameId} is no longer on the server for this account; holding its ${eventCount} event(s) and lineup edits on the device`
    : `sync: server refused ${eventCount} event(s) of game ${gameId} (RLS); holding them on the device`);
  if (reportedRefusedGames.has(gameId)) return;
  reportedRefusedGames.add(gameId);
  reportClientError('sync.failed', new Error(reason === 'missing'
    ? 'The device holds plays for a game the server no longer shows this account'
    : 'The server refused plays for a game this account can no longer score'), {
    gameId,
    details: { events: eventCount, code: reason === 'missing' ? 'game_missing' : '42501' },
  });
}

async function recordClockHeldEvents(held: readonly ClockHeldEvent[]): Promise<void> {
  if (held.length > 0) {
    console.warn(`sync: holding ${held.length} event(s) the server refused for a fast device clock`);
  }
  try {
    await database.localStorage.set(CLOCK_HELD_EVENTS_KEY, JSON.stringify(held));
  } catch (err) {
    console.warn('sync: could not record clock-held events', err);
  }
}

// ─── deletion reconciliation (H3) ───────────────────────────────────────────
//
// The pull below is a set of incremental queries (`gte(updated_at, since)`
// and friends) for games, players, channels, messages, league_players, and
// opponent_players. An incremental delta cannot tell "unchanged since last
// sync, so absent from this window" apart from "deleted, or moved out of
// this device's RLS scope" — there is no id set to diff against. The only
// fix is a separate id-only fetch of the whole table (in the same scope the
// main pull uses) and diffing that against local ids, the same technique the
// game_lineups / opponent_game_lineups diff above already uses on a mutable
// table. See `./reconcile-deletions.ts` for the pure diff and its safety
// rule: a row is only ever deleted if it was already synced at least once.
//
// game_events and messages are excluded from the id fetch — both grow
// without bound over a season, and fetching every id every cycle would be
// the "obvious fix" the design brief explicitly rejects. Instead they are
// cascaded from their parent's deletion (games → game_events, channels →
// messages) — a local re-derivation of two of the server's FK cascades from
// games.id / channels.id, not a mirror of the server's cascade as a whole.
// This is exact for game_events (append-only, only ever removed via the game
// cascade). A single message deleted while its channel survives is a soft
// delete (deleted_at), so it arrives through the pull's own window instead —
// `deleted_at >= since`, see ./message-deletions.ts — with no id fetch of the
// whole table. game_lineups gets the same treatment
// for its dirty-row gap (see below) — cascaded from `games`, not id-fetched.
//
// game_lineups also cascades from games.id server-side, and is PARTIALLY
// handled by its own reconciliation path (`lineup-sync.ts`): a game deleted
// server-side pulls an empty snapshot, and `applyServerLineupSnapshot`
// deletes local rows not present in it — but only rows already
// `syncStatus === 'synced'` (line ~205 there: "dirty mid-cycle edit — keep").
// That guard is correct for an in-flight edit mid-cycle, but once the parent
// game is confirmed gone, it has no cycle left to converge on: the snapshot
// is empty every time, so a dirty lineup row survives indefinitely instead of
// self-healing. This id-cascade below closes that gap — it derives
// game_lineups deletions from `games` confirmed deleted THIS cycle, exactly
// like the game_events cascade, and (like that cascade) carries no syncedAt
// guard, so dirty rows are included deliberately: the parent no longer
// exists server-side, so those edits can never be pushed anywhere. Lineup
// rows of a game that is merely touched (not deleted) still go through the
// existing per-game id-diff further down in pullChanges; this cascade only
// adds to that bucket, it does not replace it.
//
// Deletions are rare and a stale row lingering locally for a few minutes is
// harmless, so this does not run every sync cycle — only every
// DELETION_RECONCILE_INTERVAL_MS, tracked the same in-memory way this file
// already tracks `lifecycleReconciledGames` / `pendingSnapshotGames`. Losing
// the timestamp on an app restart just means the next cycle reconciles
// again immediately, which is the safe direction to fail in.
//
// The clock compared against this gate is the SERVER clock (`pullTimestamp`,
// already captured per cycle for the `since` checkpoint below) rather than
// the device clock, for the same reason the checkpoint itself uses it: a
// fast device clock must not make the gate open more or less often than
// intended.
const DELETION_RECONCILE_INTERVAL_MS = 15 * 60 * 1000; // 15 minutes
let lastDeletionReconcileAt = 0;

/** Makes the next sync look for deleted rows, whenever the last look was: something is known to be gone. */
export function requestDeletionCheck(): void {
  lastDeletionReconcileAt = 0;
}

/** Exported for tests; the cadence gate itself is pure. */
export function shouldReconcileDeletions(
  now: number,
  lastRunAt: number,
  intervalMs: number = DELETION_RECONCILE_INTERVAL_MS,
): boolean {
  return now - lastRunAt >= intervalMs;
}

const EPOCH_ISO = new Date(0).toISOString();

type IdSetResult = { ok: true; ids: Set<string> } | { ok: false };

// Supabase/PostgREST caps a response at a fixed row count (this project's own
// `apps/web/.../card/actions.ts:210` documents the default 1000-row cap) —
// undocumented per-request, so a naive query silently truncates once a table
// crosses it. A truncated page is `{ data: [...], error: null }`, a
// *successful* response, so it defeated both existing safety layers
// (round-1 review, Critical 1).
//
// Round-1's fix (`.order('id') + .range(offset, ...)`, stopping at a short
// page) was itself unsafe (round-2 review, N1): offset pagination re-reads a
// live table. A row deleted server-side between page N and page N+1 shifts
// every following row left by one, so the row that lands exactly on the new
// page boundary is skipped entirely — never returned on either page — and
// reads as a false deletion. On `games` this is the original catastrophic
// path verbatim, since the game_events cascade below carries no syncedAt
// guard.
//
// Every id fetch below uses KEYSET pagination instead: `.gt(<key>, cursor)`
// rather than an offset. A row deleted after the cursor cannot cause an
// already-scanned or not-yet-scanned surviving row to be skipped — the next
// page is simply "everything with a key greater than the last one we saw,"
// which is unaffected by row shifts before or after that point.
//
// N3: termination is on an EMPTY page, not a short one. `ID_FETCH_PAGE_SIZE`
// happens to equal the documented default cap; terminating on "fewer than
// pageSize" would silently reintroduce Critical 1 the moment a deployment's
// `db-max-rows` is set below that value (a capped-short page would look like
// the true last page). Terminating only on empty is correct regardless of
// the relationship between pageSize and whatever cap is actually in effect:
// if the server caps a page below pageSize, the next call's cursor simply
// continues from the last row actually received, at the cost of one extra
// round trip when a table happens to end exactly on a page boundary.
const ID_FETCH_PAGE_SIZE = 1000;
// Defensive circuit breaker: stop paginating (and report failure) rather
// than loop indefinitely if a table somehow never returns an empty page.
// With empty-page termination, MAX_ID_FETCH_PAGES full pages plus one
// terminating empty page is the real budget, so at
// ID_FETCH_PAGE_SIZE=1000 this allows 999,000 rows per table per cycle
// (999 full pages, then the 1000th call — page index 999 — must come back
// empty or the breaker trips) — far beyond anything this app's tables
// should reach — before tripping.
const MAX_ID_FETCH_PAGES = 1000;

/**
 * `cursor` is the identify-function's value from the last row of the
 * previous page, or `null` for the first page. Each table's factory decides
 * how to turn that into a `.gt(...)` (or, for a composite key, an `.or(...)`
 * keyset) filter.
 */
type PageFetcher = (
  cursor: string | null,
  limit: number,
) => PromiseLike<{
  data: Array<Record<string, unknown>> | null;
  error: { message: string } | null;
}>;

/**
 * Fetches every row of a keyset-paginated id query, looping until an empty
 * page signals the end (see the design notes above `ID_FETCH_PAGE_SIZE` for
 * why keyset + empty-termination, not offset + short-page termination).
 * Folds every failure mode — a thrown exception, a Postgrest `error`, or a
 * response with no `data` array at all (round-1 review, Important 3: `{
 * data: null, error: null }` must not be read as "confirmed empty table") —
 * into `{ ok: false }`, never into an empty-but-successful result. Exported
 * for direct testing (round-1 review, Important 5): this is the exact I/O
 * boundary where the second safety rule (a failed fetch is "no information,"
 * not "no rows") has to hold, and it needs nothing beyond a fake
 * `PromiseLike` to test.
 *
 * `getCursor` extracts the next cursor from the last row of a page — for
 * every table here this is the same function used to build the final id
 * `Set` (see `fetchIdSet`), since the row's identity IS the keyset sort key.
 */
export async function fetchAllRows(
  label: string,
  pageFactory: PageFetcher,
  getCursor: (row: Record<string, unknown>) => string,
  pageSize: number = ID_FETCH_PAGE_SIZE,
): Promise<{ ok: true; rows: Array<Record<string, unknown>> } | { ok: false }> {
  const rows: Array<Record<string, unknown>> = [];
  let cursor: string | null = null;
  try {
    for (let page = 0; page < MAX_ID_FETCH_PAGES; page++) {
      const { data, error } = await pageFactory(cursor, pageSize);
      if (error) {
        console.warn(
          `sync: ${label} id fetch failed after cursor ${cursor ?? '(start)'}; reconciling nothing for ${label} this cycle`,
          error,
        );
        return { ok: false };
      }
      if (!Array.isArray(data)) {
        console.warn(
          `sync: ${label} id fetch returned no data array after cursor ${cursor ?? '(start)'}; reconciling nothing for ${label} this cycle`,
        );
        return { ok: false };
      }
      if (data.length === 0) return { ok: true, rows };
      rows.push(...data);
      cursor = getCursor(data[data.length - 1]);
    }
    console.warn(
      `sync: ${label} id fetch exceeded ${MAX_ID_FETCH_PAGES} pages without finishing; reconciling nothing for ${label} this cycle`,
    );
    return { ok: false };
  } catch (err) {
    console.warn(
      `sync: ${label} id fetch threw; reconciling nothing for ${label} this cycle`,
      err,
    );
    return { ok: false };
  }
}

/**
 * Fetches an id-only column for one table (keyset-paginated — see
 * `fetchAllRows`) and reduces it to the id `Set` shape `computeTableDeletion`
 * expects. `identify` does double duty as both the id extractor and the
 * pagination cursor, since for every table here the row's identity is
 * exactly its keyset sort key.
 */
async function fetchIdSet(
  label: string,
  pageFactory: PageFetcher,
  identify: (row: Record<string, unknown>) => string,
): Promise<IdSetResult> {
  const result = await fetchAllRows(label, pageFactory, identify);
  if (!result.ok) return { ok: false };
  return { ok: true, ids: new Set(result.rows.map(identify)) };
}

/**
 * `players` is special: the local table mirrors two different server
 * sources merged together (see the `playerRowsById` merge in pullChanges) —
 * the coach's own roster via a bare `players` SELECT (RLS-scoped to their
 * team), and every OTHER team's/league's guest & free-agent identities via
 * the PII-free `league_player_identities()` RPC (there is no broad `players`
 * SELECT policy for those — see supabase/migrations/20260702000001).
 *
 * A bare `select('id')` on `players` alone would only return the coach's own
 * team, so every cross-team identity mirrored locally for the guest picker
 * would look "deleted" and get wiped on every reconciliation pass. The id
 * fetch must union both sources, exactly mirroring that merge — each one
 * keyset-paginated independently, and both must succeed or the whole table
 * is treated as failed (a half-correct union is not a correct scope).
 */
async function fetchPlayerIdSet(
  supabase: ReturnType<typeof getSupabaseClient>,
): Promise<IdSetResult> {
  const identify = (row: Record<string, unknown>) => row.id as string;
  const [ownTeam, leagueIdentities] = await Promise.all([
    fetchAllRows(
      'players (own team)',
      (cursor, limit) => {
        let query = supabase.from('players').select('id').order('id').limit(limit);
        if (cursor !== null) query = query.gt('id', cursor);
        return query;
      },
      identify,
    ),
    // p_since defaults to '-infinity' server-side; passed explicitly here so
    // this fetch is unambiguously "every identity", independent of what the
    // main pull's incremental p_since happens to be this cycle.
    fetchAllRows(
      'players (league identities)',
      (cursor, limit) => {
        let query = supabase
          .rpc('league_player_identities', { p_since: EPOCH_ISO })
          .order('id')
          .limit(limit);
        if (cursor !== null) query = query.gt('id', cursor);
        return query;
      },
      identify,
    ),
  ]);
  if (!ownTeam.ok || !leagueIdentities.ok) return { ok: false };
  const ids = new Set<string>();
  for (const row of ownTeam.rows as Array<{ id: string }>) ids.add(row.id);
  for (const row of leagueIdentities.rows as Array<{ id: string }>) ids.add(row.id);
  return { ok: true, ids };
}

interface DeletionResult {
  games: string[];
  players: string[];
  channels: string[];
  leaguePlayers: string[];
  opponentPlayers: string[];
  gameEvents: string[];
  messages: string[];
  gameLineups: string[];
  opponentGameLineups: string[];
}

/**
 * Converts an id-fetch outcome into the `Set<string> | null` shape
 * `computeTableDeletion` takes, in exactly one place — so there is one spot
 * for the "ok ? ids : null" mapping to get wrong, not five hand-written
 * copies (round-1 review, Important 5, point 3).
 */
function toIdSetOrNull(result: IdSetResult): Set<string> | null {
  return result.ok ? result.ids : null;
}

/**
 * Applies `computeTableDeletion` for one table and logs loudly if the
 * blast-radius guard suppressed it (round-1 review, Critical 2) — a failed
 * fetch is already logged inside `fetchAllRows`, so only the guard case
 * needs its own log here.
 */
function resolveTableDeletion(
  label: string,
  idSetResult: IdSetResult,
  localRows: Array<{ id: string; syncedAt: number | null | undefined }>,
): string[] {
  const outcome = computeTableDeletion(toIdSetOrNull(idSetResult), localRows);
  if (outcome.status === 'blast-radius-guarded') warnGuardedDeletion(label, outcome.attemptedCount, localRows);
  return outcome.ids;
}

function warnGuardedDeletion(
  label: string,
  attemptedCount: number,
  localRows: Array<{ syncedAt: number | null | undefined }>,
): void {
  const syncedRowCount = localRows.filter((r) => r.syncedAt != null).length;
  console.warn(
    `sync: ${label} deletion blast radius exceeded (${attemptedCount} of ${syncedRowCount} synced rows would have been deleted) — skipping deletion for ${label} this cycle`,
  );
}

/** Raw local rows of a game child table, tombstones (`_status = 'deleted'`) included. */
interface RawGameChildRow {
  id: string;
  game_remote_id: string;
  _status: string;
}

/**
 * Every local row of `table` under these games, including rows deleted on
 * the device but not yet pushed: a normal query hides those tombstones, and
 * a tombstone left under a game that is gone would be pushed every cycle.
 * WatermelonDB destroys a tombstone the server also reports deleted.
 */
async function fetchGameChildRows(
  table: 'game_events' | 'game_lineups' | 'opponent_game_lineups',
  gameIds: readonly string[],
): Promise<RawGameChildRow[]> {
  if (gameIds.length === 0) return [];
  return (await database
    .get(table)
    .query(Q.unsafeSqlQuery(
      `select id, game_remote_id, _status from ${table} where game_remote_id in (${gameIds.map(() => '?').join(', ')})`,
      [...gameIds],
    ))
    .unsafeFetchRaw()) as RawGameChildRow[];
}

/** The game of each opponent lineup slot removed on the device, from its local tombstone. */
async function gamesOfOpponentLineupTombstones(ids: readonly string[]): Promise<Map<string, string>> {
  const games = new Map<string, string>();
  if (ids.length === 0) return games;
  const rows = (await database
    .get('opponent_game_lineups')
    .query(Q.unsafeSqlQuery(
      `select id, game_remote_id from opponent_game_lineups where id in (${ids.map(() => '?').join(', ')})`,
      [...ids],
    ))
    .unsafeFetchRaw()) as Array<{ id: string; game_remote_id: string | null }>;
  for (const row of rows) if (row.game_remote_id) games.set(row.id, row.game_remote_id);
  return games;
}

/** Games the device holds unsent writes for: events, lineup edits or removals. */
async function loadGamesWithUnsentWrites(): Promise<Set<string>> {
  const held = new Set<string>();
  for (const table of ['game_events', 'game_lineups', 'opponent_game_lineups'] as const) {
    const rows = (await database
      .get(table)
      .query(Q.unsafeSqlQuery(`select distinct game_remote_id from ${table} where _status is not 'synced'`))
      .unsafeFetchRaw()) as Array<{ game_remote_id: string | null }>;
    for (const row of rows) if (row.game_remote_id) held.add(row.game_remote_id);
  }
  return held;
}

/**
 * Which games leave the device (`computeGameDeletion`). RLS hides a deleted
 * game and a game the user can no longer see alike, so the games absent from
 * the account's view are checked against `deleted_game_ids`: a game with no
 * row is removed with everything under it, unsent plays included, since they
 * can never upload; a game that still exists keeps its unsent writes until
 * access returns, and otherwise goes through the blast-radius guard.
 */
async function resolveGameDeletion(
  supabase: ReturnType<typeof getSupabaseClient>,
  idSetResult: IdSetResult,
  gameRows: ReadonlyArray<{ id: string; syncedAt: number | null | undefined }>,
): Promise<{ ids: string[]; confirmedGone: Set<string> }> {
  const serverIds = toIdSetOrNull(idSetResult);
  const localRows = gameRows.map((r) => ({ id: r.id, syncedAt: r.syncedAt }));
  const absent = serverIds === null ? [] : computeDeletions(serverIds, localRows);
  // Unsent writes can outlive their game row (written after an earlier cycle
  // read the game's rows, before it removed the game); they are the only
  // record of that game, so its id is checked with the server too.
  const heldGameIds = serverIds === null ? new Set<string>() : await loadGamesWithUnsentWrites();
  const orphanGameIds = orphanedWriteGameIds(heldGameIds, localRows.map((r) => r.id), serverIds);
  const goneIds = await findDeletedGames([...absent, ...orphanGameIds], async (ids) => {
    const { data, error } = await supabase.rpc('deleted_game_ids', { p_game_ids: ids });
    return { data: (data as string[] | null) ?? null, error };
  });
  const outcome = computeGameDeletion({ serverIds, localRows, goneIds, heldGameIds, orphanGameIds });
  if (outcome.status === 'blast-radius-guarded') warnGuardedDeletion('games', outcome.attemptedCount, localRows);
  if (outcome.keptForUnsentWrites.length > 0) {
    console.warn(
      `sync: keeping ${outcome.keptForUnsentWrites.length} game(s) hidden from this account that still exist, with unsent plays or lineup edits`,
    );
  }
  return { ids: outcome.ids, confirmedGone: new Set(outcome.confirmedGone) };
}

/**
 * Fetches id sets for the five small, bounded parent tables (in parallel,
 * each isolated so one table's failure doesn't block the others), diffs
 * each against its local rows (guarded by both the syncedAt safety rule and
 * the blast-radius ceiling), then derives the two unbounded child tables by
 * cascading from the games/channels actually deleted this cycle. Never
 * throws — see the try/catch around this call in pullChanges — but every
 * internal failure mode degrades to "delete nothing for that table," never
 * to "delete everything."
 */
async function reconcileServerDeletions(
  supabase: ReturnType<typeof getSupabaseClient>,
  userId: string,
): Promise<DeletionResult> {
  const [gamesIdSet, playersIdSet, channelsIdSet, leaguePlayersIdSet, oppPlayersIdSet] =
    await Promise.all([
      fetchIdSet(
        'games',
        (cursor, limit) => {
          let query = supabase.from('games').select('id').order('id').limit(limit);
          if (cursor !== null) query = query.gt('id', cursor);
          return query;
        },
        (r) => r.id as string,
      ),
      fetchPlayerIdSet(supabase),
      fetchIdSet(
        'channels',
        (cursor, limit) => {
          let query = supabase
            .from('channels')
            .select('id, channel_members!inner(user_id, can_post)')
            .eq('channel_members.user_id', userId)
            .order('id')
            .limit(limit);
          if (cursor !== null) query = query.gt('id', cursor);
          return query;
        },
        (r) => r.id as string,
      ),
      // league_players has no `id` column (composite PK: league_id,
      // player_id), so its keyset cursor is the same flattened
      // `${leagueId}:${playerId}` string already used as the local record
      // id — parsed back apart here to build a composite `.or()` keyset
      // filter: `league_id > cursorLeagueId OR (league_id = cursorLeagueId
      // AND player_id > cursorPlayerId)`, the standard tuple-comparison
      // pattern for a two-column keyset, expressed as PostgREST's `.or()`
      // syntax since there is no direct tuple-`.gt()`. Both columns are
      // UUIDs, which never contain `:`, `,`, or `.`, so the interpolated
      // values can't break the filter grammar.
      fetchIdSet(
        'league_players',
        (cursor, limit) => {
          let query = supabase
            .from('league_players')
            .select('league_id, player_id')
            .order('league_id')
            .order('player_id')
            .limit(limit);
          if (cursor !== null) {
            const { leagueId, playerRemoteId } = parseLeaguePlayerRecordId(cursor);
            query = query.or(
              `league_id.gt.${leagueId},and(league_id.eq.${leagueId},player_id.gt.${playerRemoteId})`,
            );
          }
          return query;
        },
        (r) => leaguePlayerRecordId(r.league_id as string, r.player_id as string),
      ),
      fetchIdSet(
        'opponent_players',
        (cursor, limit) => {
          let query = supabase.from('opponent_players').select('id').order('id').limit(limit);
          if (cursor !== null) query = query.gt('id', cursor);
          return query;
        },
        (r) => r.id as string,
      ),
    ]);

  const [gameRows, playerRows, channelRows, leaguePlayerRows, oppPlayerRows] = await Promise.all([
    database.get<Game>('games').query().fetch(),
    database.get<Player>('players').query().fetch(),
    database.get<Channel>('channels').query().fetch(),
    database.get<LeaguePlayer>('league_players').query().fetch(),
    database.get<OpponentPlayer>('opponent_players').query().fetch(),
  ]);

  const gameDecision = await resolveGameDeletion(supabase, gamesIdSet, gameRows);
  let games = gameDecision.ids;
  const players = resolveTableDeletion(
    'players',
    playersIdSet,
    playerRows.map((r) => ({ id: r.id, syncedAt: r.syncedAt })),
  );
  const channels = resolveTableDeletion(
    'channels',
    channelsIdSet,
    channelRows.map((r) => ({ id: r.id, syncedAt: r.syncedAt })),
  );
  const leaguePlayers = resolveTableDeletion(
    'league_players',
    leaguePlayersIdSet,
    leaguePlayerRows.map((r) => ({ id: r.id, syncedAt: r.syncedAt })),
  );
  const opponentPlayers = resolveTableDeletion(
    'opponent_players',
    oppPlayersIdSet,
    oppPlayerRows.map((r) => ({ id: r.id, syncedAt: r.syncedAt })),
  );

  // Cascades run off THIS cycle's confirmed parent deletions only — if the
  // games fetch failed (or was blast-radius-guarded), `games` is [] and no
  // event/lineup is ever cascaded from it this cycle, which is the correct,
  // conservative outcome.
  const [eventRows, messageRows, lineupRows, oppLineupRows] = await Promise.all([
    games.length > 0
      ? database
          .get<GameEvent>('game_events')
          .query(Q.where('game_remote_id', Q.oneOf(games)))
          .fetch()
      : Promise.resolve([] as GameEvent[]),
    channels.length > 0
      ? database
          .get<Message>('messages')
          .query(Q.where('channel_remote_id', Q.oneOf(channels)))
          .fetch()
      : Promise.resolve([] as Message[]),
    fetchGameChildRows('game_lineups', games),
    fetchGameChildRows('opponent_game_lineups', games),
  ]);
  // The scorer and lineup screens keep writing while this runs, and the
  // unsent-write check above was read before the existence lookup. Read it
  // again now, after the child rows: a hidden game (one still on the server)
  // that gained an unsent write meanwhile stays, and so does everything under
  // it, since every cascade below is keyed off `games`. A confirmed deletion
  // still goes: its writes can never upload.
  const hiddenRemovals = games.filter((id) => !gameDecision.confirmedGone.has(id));
  if (hiddenRemovals.length > 0) {
    const heldNow = await loadGamesWithUnsentWrites();
    const spared = new Set(hiddenRemovals.filter((id) => heldNow.has(id)));
    if (spared.size > 0) {
      console.warn(`sync: keeping ${spared.size} hidden game(s) that gained unsent writes during reconciliation`);
      games = games.filter((id) => !spared.has(id));
    }
  }
  const gameEvents = computeCascadeDeletions(
    games,
    eventRows.map((r) => ({ id: r.id, parentId: r.gameRemoteId })),
  );
  const messages = computeCascadeDeletions(
    channels,
    messageRows.map((r) => ({ id: r.id, parentId: r.channelRemoteId })),
  );
  // Deliberately no syncedAt guard, same as the two cascades above — see the
  // header comment block for why a dirty (unsynced) lineup row must be
  // included: the parent game is confirmed gone, so that edit can never be
  // pushed anywhere, and `applyServerLineupSnapshot` will otherwise preserve
  // it forever (it protects an in-flight edit mid-cycle, not a permanently
  // orphaned one). `computeCascadeDeletions` already fits this exactly: it
  // takes every row the raw query fetches (dirty rows and slots removed on
  // the device but not yet pushed alike) and cascades all of them.
  const gameLineups = computeCascadeDeletions(
    games,
    lineupRows.map((r) => ({ id: r.id, parentId: r.game_remote_id })),
  );
  // The opponent batting order goes with its game too, unsent rows included:
  // the pull's own id-diff (below, in pullChanges) leaves never-synced rows
  // alone, and a gone game's row would otherwise be offered every push.
  const opponentGameLineups = computeCascadeDeletions(
    games,
    oppLineupRows.map((r) => ({ id: r.id, parentId: r.game_remote_id })),
  );

  // Deletion audit log (round-1 review, "also required"): the only logging
  // before this was on fetch *failure* — nothing recorded what was actually
  // removed. When a coach reports "my game vanished," this is the only trail
  // that can distinguish a genuine server-side delete from a cap artifact or
  // a scope flip. Cascades carry no syncedAt guard, so the unsynced counts
  // here are the actual offline-work-loss figures for this cycle, not just
  // row counts.
  const totalDeletions =
    games.length +
    players.length +
    channels.length +
    leaguePlayers.length +
    opponentPlayers.length +
    gameEvents.length +
    messages.length +
    gameLineups.length +
    opponentGameLineups.length;
  if (totalDeletions > 0) {
    const gameEventIds = new Set(gameEvents);
    const messageIds = new Set(messages);
    const gameLineupIds = new Set(gameLineups);
    const unsyncedGameEventsDeleted = eventRows.filter(
      (r) => gameEventIds.has(r.id) && r.syncedAt == null,
    ).length;
    const unsyncedMessagesDeleted = messageRows.filter(
      (r) => messageIds.has(r.id) && r.syncedAt == null,
    ).length;
    // "Dirty" here means `syncStatus !== 'synced'` (created/updated, not yet
    // pushed), not `syncedAt == null` as used above for game_events/messages
    // — those are append-only, so "never synced" and "dirty" coincide for
    // them. game_lineups is mutable: a row can have a `syncedAt` from a prior
    // sync yet be dirty right now (a local edit since). This count is the
    // one the brief calls "the whole point" — it's the edits that would have
    // been silently stranded forever by `applyServerLineupSnapshot`'s
    // dirty-row guard had this cascade not existed.
    const dirtyLineupsCascaded = lineupRows.filter(
      (r) => gameLineupIds.has(r.id) && r._status !== 'synced',
    ).length;
    console.warn('sync: deletion reconciliation removing local rows this cycle', {
      games: games.length,
      players: players.length,
      channels: channels.length,
      leaguePlayers: leaguePlayers.length,
      opponentPlayers: opponentPlayers.length,
      gameEvents: gameEvents.length,
      unsyncedGameEventsDeleted,
      messages: messages.length,
      unsyncedMessagesDeleted,
      gameLineups: gameLineups.length,
      dirtyLineupsCascaded,
      opponentGameLineups: opponentGameLineups.length,
    });
  }

  return {
    games,
    players,
    channels,
    leaguePlayers,
    opponentPlayers,
    gameEvents,
    messages,
    gameLineups,
    opponentGameLineups,
  };
}

const EMPTY_DELETIONS: DeletionResult = {
  games: [],
  players: [],
  channels: [],
  leaguePlayers: [],
  opponentPlayers: [],
  gameEvents: [],
  messages: [],
  gameLineups: [],
  opponentGameLineups: [],
};

/**
 * After a sequence-number collision (pg error 23505 on the game_events
 * unique(game_id, sequence_number) constraint), shift the local WDB
 * records' sequence numbers so they start above the server's current
 * max. Next sync cycle will push them successfully.
 *
 * `failedEvents` comes from WatermelonDB's changes.created array — each
 * entry is a raw record shape whose `id` field is the WDB internal id.
 */
async function reconcileSequenceNumbers(
  failedEvents: ReadonlyArray<Record<string, unknown>>,
  supabase: ReturnType<typeof getSupabaseClient>,
): Promise<void> {
  const byGame = new Map<string, Array<Record<string, unknown>>>();
  for (const e of failedEvents) {
    const gameRemoteId = e.game_remote_id as string | undefined;
    if (!gameRemoteId) continue;
    const list = byGame.get(gameRemoteId) ?? [];
    list.push(e);
    byGame.set(gameRemoteId, list);
  }

  const renumbers: Array<{ wdbId: string; newSeq: number }> = [];

  for (const [gameRemoteId, events] of byGame) {
    const { data, error } = await supabase
      .from('game_events')
      .select('sequence_number')
      .eq('game_id', gameRemoteId)
      .order('sequence_number', { ascending: false })
      .limit(1);

    if (error) {
      console.warn('sync: could not fetch server max seq for reconciliation', error);
      continue;
    }

    const serverMax = (data?.[0]?.sequence_number as number | undefined) ?? 0;

    const accepted = new Map<string, number>();
    for (let offset = 0; offset < events.length; offset += 200) {
      const ids = events.slice(offset, offset + 200).map((event) => String(event.remote_id));
      const { data: acceptedRows, error: acceptedError } = await supabase.from('game_events')
        .select('id, sequence_number').eq('game_id', gameRemoteId).in('id', ids);
      if (acceptedError) throw acceptedError;
      for (const event of acceptedRows ?? []) accepted.set(event.id, event.sequence_number);
    }
    const planned = reconcilePendingSequences(events.map((event) => ({
      id: String(event.remote_id), sequenceNumber: Number(event.sequence_number),
    })), accepted, serverMax);
    const localById = new Map(events.map((event) => [String(event.remote_id), event]));
    for (const event of planned) {
      const local = localById.get(event.id)!;
      if (event.sequenceNumber !== local.sequence_number) {
        renumbers.push({ wdbId: String(local.id), newSeq: event.sequenceNumber });
      }
    }
  }

  if (renumbers.length === 0) return;

  await database.write(async () => {
    const collection = database.get<GameEvent>('game_events');
    for (const { wdbId, newSeq } of renumbers) {
      const record = await collection.find(wdbId);
      await record.update((r) => {
        r.sequenceNumber = newSeq;
      });
    }
  });
}

// Games whose post-sync server-snapshot convergence failed and must be
// retried on subsequent cycles. In-memory only: an app restart loses the
// set, leaving those games stale-but-consistent until the next server-side
// lineup edit re-pulls them.
const pendingSnapshotGames = new Set<string>();

/** `fetchAllPages` with the row type of the Supabase query it pages through. */
async function readAllRows<T extends Record<string, unknown>>(
  label: string,
  makeQuery: () => PromiseLike<{ data: T[] | null }>,
  options?: Parameters<typeof fetchAllPages>[2],
): Promise<T[]> {
  return (await fetchAllPages(label, makeQuery as unknown as () => BackfillQuery, options)) as T[];
}

/**
 * Syncs the local WatermelonDB with Supabase.
 *
 * PULL: Fetches all records changed since the last sync from Supabase.
 * PUSH: Sends locally-created game_events (and any offline messages) to Supabase.
 *
 * Game events are immutable (append-only). Use upsert with ignoreDuplicates=true
 * so replays of the same event from offline devices are safe.
 */
export async function syncWithSupabase(): Promise<void> {
  const supabase = getSupabaseClient();

  // Games whose lineup push deferred to the server version (LWW skip);
  // converged after the sync cycle via applyServerLineupSnapshot.
  const skippedLineupGames: string[] = [];
  // Dirty lineup state computed once per cycle (pull runs before push inside
  // synchronize, and pull applies server rows as already-synced, so the two
  // phases can share one snapshot).
  let dirtyLineupState: Awaited<ReturnType<typeof getDirtyLineupState>> | null = null;

  // Whether game_events reached the server this cycle. Set inside pushChanges
  // after the game_events upsert succeeds — used so lifecycle reconciliation
  // still runs when a LATER deferred step (lineup/guest) fails the cycle, but
  // NOT when the event push itself failed (which would risk finalizing a game
  // whose events are not yet on the server).
  let eventsPushed = false;
  let syncOk = false;
  // The user's active teams as of this pull, recorded once WatermelonDB has
  // applied it (onDidPullChanges) so a failed backfill is retried.
  let pulledTeamIds: string[] | null = null;
  let teamMembershipChanged = false;

  try {
  await synchronize({
    database,

    pullChanges: async ({ lastPulledAt, migration }: SyncPullArgs) => {
      const epoch = new Date(0).toISOString();
      const since = lastPulledAt ? new Date(lastPulledAt).toISOString() : epoch;

      // On the first sync after a local schema migration, WatermelonDB tells
      // us which tables/columns are new so we can backfill them from epoch
      // without resetting the whole database.
      const migratedTables = new Set(migration?.tables ?? []);
      const migratedColumnTables = new Set((migration?.columns ?? []).map((c) => c.table));
      const lineupsSince = migratedTables.has('game_lineups') ? epoch : since;
      // localStorage.get JSON-parses the stored value, so a corrupt register
      // throws here; treat it as unknown (re-read everything) instead.
      let storedKnownTeamIds: string | null = null;
      try {
        storedKnownTeamIds = (await database.localStorage.get<string>(KNOWN_TEAMS_KEY)) ?? null;
      } catch (err) {
        console.warn(`sync: ${KNOWN_TEAMS_KEY} is unreadable; backfilling every team`, err);
      }
      const knownTeamIds = parseKnownTeamIds(storedKnownTeamIds);
      // With no register the device can't trust its checkpoint (see
      // KNOWN_TEAMS_KEY). The team backfill doesn't cover the league tables
      // or a league-owned opponent team's players (it has no team_id), so read
      // those from the beginning too.
      const leagueSince = knownTeamIds == null ? epoch : since;
      const leaguePlayersSince = migratedTables.has('league_players') ? epoch : leagueSince;
      const playersSince = migratedColumnTables.has('players') ? epoch : since;
      const leagueIdentitiesSince = migratedColumnTables.has('players') ? epoch : leagueSince;
      // opponent_players gained league roster links and placeholders in v6.
      const oppPlayersSince =
        migratedTables.has('opponent_players') || migratedColumnTables.has('opponent_players')
          ? epoch
          : leagueSince;
      // games gained opponent_team_id in schema v3; backfill it from epoch on
      // the first sync after that migration or existing rows keep a null
      // column and the opponent roster stays unreachable.
      const gamesSince = migratedColumnTables.has('games') ? epoch : since;

      const { data: { user } } = await supabase.auth.getUser();
      if (!user?.id) {
        throw new Error('Cannot sync: user is not authenticated');
      }
      const userId = user.id;

      // The next checkpoint must come from the SERVER clock — the pull
      // filters on server-generated timestamps, and a fast device clock
      // would permanently skip rows committed "before" its inflated time.
      // Captured BEFORE the queries so overlap re-pulls (idempotent) rather
      // than gaps.
      const serverTimeResult = await supabase.rpc('server_time');
      if (serverTimeResult.error) throw serverTimeResult.error;
      const pullTimestamp = new Date(serverTimeResult.data as string).getTime();

      // Every table is read in pages: PostgREST silently caps a response at
      // 1000 rows, and the checkpoint then moves past the rows it left out,
      // so a device would never receive them.
      const [gameRows, eventRows, playerRows, leagueIdentityRows, channelRows, messageRows, deletedMessageRows, lineupRows, leaguePlayerRows, oppPlayerRows, pulledDirtyState] =
        await Promise.all([
          readAllRows('games', () => supabase.from('games').select('*').gte('updated_at', gamesSince)),
          readAllRows('game_events', () => supabase.from('game_events').select('*').gte('synced_at', since)),
          readAllRows('players', () => supabase.from('players').select('*').gte('updated_at', playersSince)),
          // PII-free identities of league-registered players (other teams'
          // rosters, guests, free agents) — feeds the offline guest picker.
          readAllRows('league_player_identities', () => supabase.rpc('league_player_identities', { p_since: leagueIdentitiesSince })),
          readAllRows('channels', () => supabase
            .from('channels')
            .select('*, channel_members!inner(user_id, can_post)')
            .eq('channel_members.user_id', userId)
            .gte('updated_at', since)),
          readAllRows('messages', () => supabase
            .from('messages')
            .select('*, user_profiles!sender_id(first_name, last_name)')
            .gte('created_at', since)),
          // Older messages deleted since the last pull: their rows predate the
          // created_at window, so only their ids come (see message-deletions.ts).
          readAllRows('deleted messages', () => supabase.from('messages').select('id').gte('deleted_at', deletedMessagesSince(since))),
          readAllRows('game_lineups', () => supabase.from('game_lineups').select('*').gte('updated_at', lineupsSince)),
          // No `id` column: its key is the (league, player) pair.
          readAllRows(
            'league_players',
            () => supabase.from('league_players').select('*').gte('registered_at', leaguePlayersSince),
            { key: ['league_id', 'player_id'] },
          ),
          readAllRows('opponent_players', () => supabase.from('opponent_players').select('*').gte('updated_at', oppPlayersSince)),
          getDirtyLineupState(database),
        ]);

      // Rows of a team the user joined since the last pull predate the
      // timestamp window, so read those teams in full (see team-backfill.ts).
      // Best-effort, like deletion reconciliation: a failure here must not
      // reject the pull and so block the push of queued events.
      let backfill = EMPTY_TEAM_BACKFILL;
      const membershipResult = await supabase
        .from('team_members')
        .select('team_id')
        .eq('user_id', userId)
        .eq('is_active', true);
      if (membershipResult.error) {
        console.warn('sync: team membership lookup failed; skipping team backfill this cycle', membershipResult.error);
      } else {
        const currentTeamIds = [...new Set((membershipResult.data ?? []).map((row) => row.team_id))];
        const { backfillTeamIds, membershipChanged } = planTeamBackfill({
          knownTeamIds,
          currentTeamIds,
          isFirstPull: !lastPulledAt,
        });
        const loaded = await loadTeamBackfill(supabase as unknown as BackfillClient, {
          currentTeamIds,
          backfillTeamIds,
          userId,
        });
        backfill = loaded.backfill;
        pulledTeamIds = loaded.loadedTeamIds;
        teamMembershipChanged = membershipChanged;
      }

      const pulledGameRows = mergeRowsById(backfill.games, gameRows);
      const pulledEventRows = mergeRowsById(backfill.gameEvents, eventRows);
      const pulledPlayerRows = mergeRowsById(backfill.players, playerRows);
      // Likewise for a channel the user was added to: its messages predate the
      // window (see channel-backfill.ts). A first pull reads everything anyway.
      const channelBackfill = lastPulledAt
        ? await loadChannelBackfill(supabase as unknown as BackfillClient, {
            userId,
            localChannelIds: (await database.get<Channel>('channels').query().fetch()).map((channel) => channel.id),
            pulledChannelIds: channelRows.map((row) => row.id as string),
            skipChannelIds: backfill.channels.map((row) => row.id as string),
            // Only a signed-in user may call it, so a lost session is an error, not an empty list.
            listChannelIds: async () => {
              const { data, error } = await supabase.rpc('readable_channel_ids');
              if (error) throw error;
              return (data ?? []) as string[];
            },
          })
        : EMPTY_CHANNEL_BACKFILL;
      const heldChannelIds = new Set(channelBackfill.failedChannelIds);

      const pulledChannelRows = mergeRowsById(
        [...backfill.channels, ...channelBackfill.channels],
        channelRows.filter((row) => !heldChannelIds.has(row.id as string)),
      );
      const pulledMessageRows = mergeRowsById([...backfill.messages, ...channelBackfill.messages], messageRows);
      const pulledLineupRows = mergeRowsById(backfill.gameLineups, lineupRows);
      const pulledOppPlayerRows = mergeRowsById(backfill.opponentPlayers, oppPlayerRows);

      const tournamentIds = [
        ...new Set(
          pulledGameRows
            .map((game) => game.tournament_id)
            .filter((id): id is string => typeof id === 'string'),
        ),
      ];
      const tournamentSettingsById = new Map<string, unknown>();
      if (tournamentIds.length > 0) {
        const { data: tournaments, error: tournamentsError } = await supabase
          .from('tournaments')
          .select('id, scoring_settings')
          .in('id', tournamentIds);
        if (tournamentsError) throw tournamentsError;
        for (const tournament of tournaments ?? []) {
          tournamentSettingsById.set(tournament.id, tournament.scoring_settings);
        }
      }

      // Opponent batting orders. opponent_game_lineups has no updated_at
      // server-side, so a timestamp window would never re-deliver an edited
      // row — instead refresh the whole order for the games this cycle
      // touched, plus any game with local opponent rows so a server-side
      // deletion still reaches the device. The tables are tiny (a batting
      // order, not a season), so a full read per touched game is cheap.
      const oppLineupGameIds = [
        ...new Set([
          ...pulledGameRows.map((g) => g.id as string),
          ...(
            await database
              .get<OpponentGameLineup>('opponent_game_lineups')
              .query()
              .fetch()
          ).map((r) => r.gameRemoteId),
        ]),
      ];
      let oppLineupRows: Record<string, unknown>[] = [];
      let deletedOppLineupIds: string[] = [];
      if (oppLineupGameIds.length > 0) {
        // Chunked and paged: a team backfill can put a whole history here,
        // and a capped response would read as server-side deletions below.
        oppLineupRows = await fetchAllByParentIds(supabase as unknown as BackfillClient, {
          table: 'opponent_game_lineups',
          select: '*',
          parentColumn: 'game_id',
          parentIds: oppLineupGameIds,
        });

        // Rows the device holds for a refreshed game that the server no
        // longer has were deleted elsewhere; Postgres keeps no tombstones,
        // so diff the id sets. Locally-created rows not yet pushed are
        // excluded — they are absent server-side because they have not been
        // sent, not because anyone deleted them.
        const serverIds = new Set(oppLineupRows.map((r) => r.id as string));
        const localRows = await database
          .get<OpponentGameLineup>('opponent_game_lineups')
          .query(Q.where('game_remote_id', Q.oneOf(oppLineupGameIds)))
          .fetch();
        deletedOppLineupIds = localRows
          .filter((r) => r.syncedAt != null && !serverIds.has(r.id))
          .map((r) => r.id);
      }

      dirtyLineupState = pulledDirtyState;

      // A league game's result written onto this team's row must not end a
      // game this phone is still scoring (see keepLocalPlayOverWrittenResult).
      const localPlayByGame = await loadLocalPlayState(
        pulledGameRows.filter((g) => g.result_source != null).map((g) => g.id as string),
      );

      // Merge the RLS-scoped players pull with the league-identity RPC,
      // preferring the full table row when a player appears in both (the
      // coach's own roster is registered in the league too).
      const playerRowsById = new Map<string, Record<string, unknown>>();
      for (const row of leagueIdentityRows) playerRowsById.set(row.id, row);
      for (const row of pulledPlayerRows) playerRowsById.set(row.id as string, row);

      // Lineups are mutable, so the pull needs two extra steps:
      //  1. Drop pulled rows for games with unsynced local lineup edits —
      //    pull runs before push inside synchronize(), and applying a web
      //    delete-reinsert here would destroy the device's rows before the
      //    mobile-wins push gets to run.
      //  2. Derive deletions for touched games by diffing the server's full
      //    id set against local rows — a web save deletes and reinserts
      //    rows, and Postgres keeps no tombstones. "Touched" games come from
      //    pulled lineup rows AND pulled game rows that have local lineup
      //    rows: the game_lineups tombstone trigger touches the parent
      //    game's updated_at on every lineup change, so even a web save that
      //    EMPTIES a lineup re-pulls the game and its deletions propagate.
      const { dirtyGameIds } = pulledDirtyState;
      const pulledLineups = pulledLineupRows.filter(
        (r) => !dirtyGameIds.has(r.game_id),
      );
      const pulledGameIds = pulledGameRows.map((g) => g.id as string);
      const gamesWithLocalLineups =
        pulledGameIds.length > 0
          ? (
              await database
                .get<GameLineup>('game_lineups')
                .query(Q.where('game_remote_id', Q.oneOf(pulledGameIds)))
                .fetch()
            ).map((r) => r.gameRemoteId)
          : [];
      const touchedGameIds = [
        ...new Set([...pulledLineups.map((r) => r.game_id), ...gamesWithLocalLineups]),
      ].filter((id) => !dirtyGameIds.has(id));
      let deletedLineupIds: string[] = [];
      if (touchedGameIds.length > 0) {
        // Chunked and paged for the same reason as the opponent lineups.
        const [serverIdRows, localRows] = await Promise.all([
          fetchAllByParentIds(supabase as unknown as BackfillClient, {
            table: 'game_lineups',
            select: 'id',
            parentColumn: 'game_id',
            parentIds: touchedGameIds,
          }),
          database
            .get<GameLineup>('game_lineups')
            .query(Q.where('game_remote_id', Q.oneOf(touchedGameIds)))
            .fetch(),
        ]);
        deletedLineupIds = computeLineupDeletes(
          serverIdRows.map((r) => String(r.id)),
          localRows.map((r) => r.id),
        );
      }

      // Server-side deletions (H3) — gated behind a cadence, not run every
      // cycle (see DELETION_RECONCILE_INTERVAL_MS above). `pullTimestamp` is
      // the server clock already captured above; using it here (rather than
      // the device clock) keeps the cadence consistent with the rest of this
      // pull even if the device clock is off.
      //
      // The whole attempt is wrapped: this is a best-effort cleanup step the
      // brief treats as optional (a stale row lingering is harmless), and it
      // must never be able to fail the entire sync cycle — which would also
      // block the push of queued offline events, since push runs after pull
      // inside synchronize() (round-1 review, Important 4). Every internal
      // failure path already degrades gracefully to "skip that table," but
      // this catches anything else (e.g. a WDB read throwing) and degrades
      // the whole cycle to "skip every table" rather than aborting the pull.
      let deletions = EMPTY_DELETIONS;
      if (shouldReconcileDeletions(pullTimestamp, lastDeletionReconcileAt)) {
        lastDeletionReconcileAt = pullTimestamp;
        try {
          deletions = await reconcileServerDeletions(supabase, userId);
        } catch (err) {
          console.warn(
            'sync: deletion reconciliation failed; skipping all deletions this cycle',
            err,
          );
        }
      }

      // Channels the user is out of go now, whatever the reconciliation's
      // interval and ceiling: the server listed theirs. Unsent messages in them
      // go too, as they can never be delivered.
      const goneChannelIds = channelBackfill.goneChannelIds;
      if (goneChannelIds.length > 0) {
        const goneMessages = await database.get<Message>('messages').query(Q.where('channel_remote_id', Q.oneOf(goneChannelIds))).fetch();
        const gone = new Set(goneChannelIds);
        deletions = {
          ...deletions,
          channels: [...new Set([...deletions.channels, ...goneChannelIds])],
          messages: [...new Set([
            ...deletions.messages,
            ...goneMessages.filter((message) => gone.has(message.channelRemoteId)).map((message) => message.id),
          ])],
        };
      }

      // Soft-deleted messages come off the device instead of arriving blank,
      // whether pulled with deleted_at set or deleted since the last pull.
      const messageChanges = splitDeletedMessages(
        pulledMessageRows,
        deletedMessageRows.map((row) => row.id as string),
        deletions.messages,
      );

      // Every pulled row goes in `updated`, never `created`.
      //
      // The pull is a timestamp window (`gte(updated_at, since)`) — it cannot
      // tell a row born since the last sync from one merely edited since, and
      // it re-delivers rows the device itself just pushed (their server-set
      // synced_at lands inside the window). Reporting those as `created` makes
      // WatermelonDB log "Server wants client to create record X, but it
      // already exists locally… could be a serious bug" for every echoed row,
      // burying real diagnostics. `updated` is the documented shape for a
      // backend that can't distinguish the two: WDB updates the row when it
      // exists and creates it when it doesn't. `sendCreatedAsUpdated` below
      // tells it we mean this, silencing the mirror-image warning.
      // dropRowsBeingDeleted: a game deleted while this pull ran can have a
      // row both pulled and cascaded, which WatermelonDB refuses.
      return {
        changes: dropRowsBeingDeleted({
          games: {
            created: [],
            updated: pulledGameRows.map((game) =>
              keepLocalPlayOverWrittenResult(
                mapGame(game, tournamentSettingsById),
                localPlayByGame.get(game.id as string),
              ),
            ),
            deleted: deletions.games,
          },
          game_events: {
            created: [],
            updated: pulledEventRows.map(mapGameEvent),
            deleted: deletions.gameEvents,
          },
          players: {
            created: [],
            updated: [...playerRowsById.values()].map(mapPlayer),
            deleted: deletions.players,
          },
          channels: {
            created: [],
            updated: pulledChannelRows.map(mapChannel),
            deleted: deletions.channels,
          },
          messages: {
            created: [],
            updated: messageChanges.live.map(mapMessage),
            deleted: messageChanges.deletedIds,
          },
          game_lineups: {
            created: [],
            updated: pulledLineups.map(mapGameLineup),
            // Two independent sources, unioned: `deletedLineupIds` (the
            // per-touched-game id-diff, above) and `deletions.gameLineups`
            // (the cascade off games confirmed deleted THIS cycle, including
            // dirty rows — see reconcileServerDeletions). They should never
            // overlap in practice — a deleted game is absent from this
            // cycle's games/lineups pulls, so it can never become "touched"
            // — but a Set dedupes defensively rather than relying on that.
            deleted: [...new Set([...deletedLineupIds, ...deletions.gameLineups])],
          },
          league_players: {
            created: [],
            updated: leaguePlayerRows.map(mapLeaguePlayer),
            deleted: deletions.leaguePlayers,
          },
          opponent_players: {
            created: [],
            updated: pulledOppPlayerRows.map(mapOpponentPlayer),
            deleted: deletions.opponentPlayers,
          },
          opponent_game_lineups: {
            created: [],
            updated: oppLineupRows.map(mapOpponentGameLineup),
            deleted: [...new Set([...deletedOppLineupIds, ...deletions.opponentGameLineups])],
          },
        }, new Set(deletions.games)),
        timestamp: pullTimestamp,
      };
    },

    pushChanges: async ({ changes }: SyncPushArgs) => {
      // SyncDatabaseChangeSet in this codebase's @nozbe/watermelondb types
      // does not declare our tables, so we cast through unknown.
      const tableChanges = changes as unknown as Record<
        string,
        {
          created?: Array<Record<string, unknown>>;
          updated?: Array<Record<string, unknown>>;
          deleted?: string[];
        }
      >;

      // Push order: regular game events FIRST — they're the live-game lifeline
      // (parents' live scores, pitch counts) and must never be starved by a
      // lineup or guest failure. Then guest players before league_players and
      // lineups (both FK to players); their errors are collected and thrown
      // at the END so a poisoned row can't block the other steps while WDB
      // still keeps everything unsynced for retry (the events upsert is
      // idempotent, so re-pushing next cycle is safe). Messages go LAST,
      // after the deferred throw — their insert is NOT idempotent, so they
      // must not run in a cycle that is already destined to fail and retry.

      const createdEvents = tableChanges.game_events?.created ?? [];
      const orderedCreatedEvents = [...createdEvents].sort((a, b) =>
        String(a.game_remote_id).localeCompare(String(b.game_remote_id)) || Number(a.sequence_number) - Number(b.sequence_number));
      const tournamentGameIds = new Set<string>();
      for (const gameId of new Set(orderedCreatedEvents.map((event) => String(event.game_remote_id)))) {
        const games = await database.get<Game>('games').query(Q.where('remote_id', gameId)).fetch();
        if (games[0]?.tournamentId) tournamentGameIds.add(gameId);
      }
      const skippedPayloadIds: string[] = [];
      const eventWrites = orderedCreatedEvents.flatMap((event) => {
        const payload = safeParsePayload(event.payload as string);
        if (payload === null) {
          skippedPayloadIds.push(String(event.remote_id || `wdb:${event.id}`));
          return [];
        }
        return [{ id: String(event.remote_id), game_id: String(event.game_remote_id),
          sequence_number: Number(event.sequence_number), event_type: String(event.event_type),
          inning: Number(event.inning), is_top_of_inning: Boolean(event.is_top_of_inning), payload,
          occurred_at: new Date(Number(event.occurred_at)).toISOString(),
          created_by: String(event.created_by), device_id: String(event.device_id) }];
      });
      // Regular games keep the existing bulk upload before other mutable data.
      // Events the server refuses for a fast device clock are held on the
      // device (rejected back to WatermelonDB below) while the rest push.
      const clockHeld: ClockHeldEvent[] = [];
      // Events of games the server refuses under RLS (deleted, a team the
      // user left): held unsynced like clock-held ones, without failing the
      // cycle for every other game (refused-game-push.ts).
      const refusedEventIds = new Set<string>();
      // The same games' lineup edits are held back with them. For an RLS
      // refusal the server refuses those too, and one refused write must not
      // fail the cycle; for an imported game it accepts them, and they are
      // held so they upload together with the plays once the import is removed.
      const refusedGames = new Set<string>();
      // Games the server refuses plays for because a coach imported their
      // book: held like refused ones, and listed in the import register.
      const importHeld: ImportHeldGame[] = [];
      refusedLifecycleGames = refusedGames;
      // Games the server no longer shows this account (deleted, a team the
      // user left) are held before anything is sent: a tournament game's
      // start would answer "Game not found" and fail the cycle, and their
      // lineup writes would be refused too (missing-games.ts).
      const lineupDirty = dirtyLineupState ?? (await getDirtyLineupState(database));
      // Opponent batting-order slots removed on the device arrive as bare ids;
      // their game comes from the local tombstone. A delete RLS filters away
      // reports success with nothing removed, so a hidden game's removals
      // must be held with it, never sent and lost.
      const deletedOppLineups = (tableChanges.opponent_game_lineups?.deleted ?? []) as unknown as string[];
      const deletedOppLineupGames = await gamesOfOpponentLineupTombstones(deletedOppLineups);
      const pendingWriteGameIds = new Set([
        ...eventWrites.map((event) => event.game_id),
        ...[...(tableChanges.opponent_game_lineups?.created ?? []), ...(tableChanges.opponent_game_lineups?.updated ?? [])]
          .map((lineup) => String(lineup.game_remote_id)),
        ...deletedOppLineupGames.values(),
        ...lineupDirty.dirtyGameIds,
      ]);
      const missingGames = await findGamesMissingOnServer(pendingWriteGameIds, async (ids) =>
        await supabase.from('games').select('id').in('id', ids));
      for (const gameId of missingGames) {
        refusedGames.add(gameId);
        const held = eventWrites.filter((event) => event.game_id === gameId);
        for (const event of held) refusedEventIds.add(event.id);
        reportRefusedGameOnce(gameId, held.length, 'missing');
      }
      const regularEvents = eventWrites.filter((event) =>
        !tournamentGameIds.has(event.game_id) && !refusedGames.has(event.game_id));
      if (regularEvents.length > 0) {
        const { held, error, refusedGameIds, importedGameIds } = await pushEventsIsolatingRefusedGames(regularEvents, (rows) =>
          pushEventsHoldingClockAhead(rows, async (batch) =>
            (await supabase.from('game_events').upsert(batch, { onConflict: 'id', ignoreDuplicates: true })).error));
        clockHeld.push(...held);
        for (const gameId of refusedGameIds) {
          refusedGames.add(gameId);
          const refused = regularEvents.filter((event) => event.game_id === gameId);
          for (const event of refused) refusedEventIds.add(event.id);
          reportRefusedGameOnce(gameId, refused.length);
        }
        for (const gameId of importedGameIds) {
          refusedGames.add(gameId);
          const imported = regularEvents.filter((event) => event.game_id === gameId);
          for (const event of imported) refusedEventIds.add(event.id);
          importHeld.push({ gameId, eventCount: imported.length });
        }
        if (error) {
          if (error.code === '23505' || error.code === '40001') {
            await reconcileSequenceNumbers(orderedCreatedEvents.filter((event) => !tournamentGameIds.has(String(event.game_remote_id))), supabase);
          }
          throw error;
        }
        eventsPushed = true;
      }
      await quarantineEventIds(skippedPayloadIds);
      const preparedTournamentLineups = new Set<string>();

      // Steps 2-4 collect failures instead of throwing immediately: a single
      // poisoned guest row or lineup game must not abort the cycle before the
      // other lineup games push. The aggregate throw at the end still fails
      // the cycle so WDB leaves everything unsynced and retries.
      const deferredErrors: string[] = [];

      // 2-3. Guest players created or edited offline, and their league
      // guest-pool registrations. Mobile only ever creates guest-only
      // identities; filter defensively so a pulled roster row can never leak
      // into a write. Client UUID becomes the server PK, like game_events.
      // Plain inserts (a duplicate key counts as done) and edits through
      // fn_update_guest_player, because scorers have no SELECT on guest rows;
      // a refused guest is retried alone and reported, and its lineup rows
      // are withheld below (see guest-player-push.ts).
      const guestPush = await pushGuestPlayers(
        guestRows(tableChanges.players?.created),
        guestRows(tableChanges.players?.updated),
        tableChanges.league_players?.created ?? [],
        {
          insertPlayers: (writes) => supabase.from('players').insert(writes),
          registerInLeague: (writes) => supabase.from('league_players').insert(writes),
          updatePlayer: async (id, fields) => {
            const { data, error } = await supabase.rpc('fn_update_guest_player', {
              p_player_id: id,
              p_first_name: fields.first_name,
              p_last_name: fields.last_name,
              p_jersey_number: fields.jersey_number as number,
            });
            return { changed: data === true, error };
          },
        },
      );
      deferredErrors.push(...guestPush.errors);
      const withheldGuestIds = guestPush.failedIds;

      // 3b. Opponent players added at the field. RLS lets a coach on the
      // game's team insert these directly, so there is no server action in
      // the path and the whole flow works offline. Client UUID becomes the
      // server PK, like game_events. A placeholder the server has since
      // matched is refused by RLS; pushOpponentPlayers drops it rather than
      // letting it fail every row with it (see opponent-player-push.ts).
      const createdOppPlayers = tableChanges.opponent_players?.created ?? [];
      const updatedOppPlayers = tableChanges.opponent_players?.updated ?? [];
      const oppPlayerRows = [...createdOppPlayers, ...updatedOppPlayers];
      if (oppPlayerRows.length > 0) {
        const oppPlayerPush = await pushOpponentPlayers(oppPlayerRows, (writes) =>
          supabase.from('opponent_players').upsert(writes, { onConflict: 'id' }),
        );
        deferredErrors.push(...oppPlayerPush.errors);
      }

      // 3c. Opponent batting order. Must follow 3b — opponent_player_id is a
      // foreign key, and a batter added mid-game pushes both rows in the same
      // cycle. unique(game_id, opponent_player_id) means a re-slotted batter
      // conflicts on that pair rather than on id, so target it explicitly.
      const allOppLineupWrites = [
        ...(tableChanges.opponent_game_lineups?.created ?? []),
        ...(tableChanges.opponent_game_lineups?.updated ?? []),
      ];
      const heldOppLineupIds = [
        ...allOppLineupWrites
          .filter((l) => refusedGames.has(String(l.game_remote_id)))
          .map((l) => String(l.id)),
        ...deletedOppLineups.filter((id) => refusedGames.has(deletedOppLineupGames.get(id) ?? '')),
      ];
      const oppLineupWrites = allOppLineupWrites.filter((l) => !refusedGames.has(String(l.game_remote_id)));
      if (oppLineupWrites.length > 0) {
        const { error } = await supabase.from('opponent_game_lineups').upsert(
          oppLineupWrites.map((l) => ({
            id: l.remote_id as string,
            game_id: l.game_remote_id as string,
            opponent_player_id: l.opponent_player_remote_id as string,
            batting_order: (l.batting_order as number | null) ?? null,
            starting_position: ((l.starting_position as string | null) || null) as PlayerPosition | null,
            is_starter: (l.is_starter as boolean | undefined) ?? true,
          })),
          { onConflict: 'game_id,opponent_player_id' },
        );
        if (error) deferredErrors.push(`opponent_game_lineups upsert: ${error.message}`);
      }

      const oppLineupDeletes = deletedOppLineups.filter(
        (id) => !refusedGames.has(deletedOppLineupGames.get(id) ?? ''),
      );
      if (oppLineupDeletes.length > 0) {
        const { error } = await supabase
          .from('opponent_game_lineups')
          .delete()
          .in('id', oppLineupDeletes);
        if (error) deferredErrors.push(`opponent_game_lineups delete: ${error.message}`);
      }

      // Tournament starts/changes need their roster identities and starting
      // lineup on the server first. A rejected game holds its own later events;
      // other games still upload before we fail the cycle to preserve retry data.
      // A tournament game whose lineup has a guest the server doesn't have
      // yet must not start: its lineup freezes at the start, without that
      // guest. Its plays wait on the device (the guest error fails this
      // cycle, so WatermelonDB keeps them unsynced) until the guest is up.
      const liveTournamentGameIds = new Set([...tournamentGameIds].filter((gameId) => !refusedGames.has(gameId)));
      const tournamentGamesWaiting = await gamesWaitingOnGuests(database, liveTournamentGameIds, withheldGuestIds);
      for (const gameId of tournamentGamesWaiting) {
        deferredErrors.push(`tournament game=${gameId}: plays wait until its guest players reach the server`);
      }
      const tournamentEvents = eventWrites.filter(
        (event) => liveTournamentGameIds.has(event.game_id) && !tournamentGamesWaiting.has(event.game_id),
      );
      const tournamentResult = await pushTournamentEventQueue(tournamentEvents, {
        prepare: async (gameId) => {
          const dirty = await getDirtyLineupState(database);
          if (!dirty.dirtyGameIds.has(gameId)) return;
          const result = await pushLineupsForGame(
            supabase, database, gameId, dirty.localEditedAtMsByGame.get(gameId) ?? 0, withheldGuestIds,
          );
          preparedTournamentLineups.add(gameId);
          if (result === 'skipped') skippedLineupGames.push(gameId);
        },
        start: async (event) => {
          const { error } = await supabase.rpc('start_tournament_game_for_user', {
            p_game_id: event.game_id, p_event_id: event.id, p_sequence_number: event.sequence_number,
            p_payload: event.payload as Json, p_occurred_at: event.occurred_at,
          });
          if (error) throw error;
          eventsPushed = true;
        },
        send: async (event) => {
          const { error } = await supabase.from('game_events').upsert([event as GameEventInsert], { onConflict: 'id', ignoreDuplicates: true });
          if (error) throw error;
          eventsPushed = true;
        },
        cancel: async (change, cancellation) => {
          const { error } = await supabase.rpc('sync_cancelled_tournament_lineup_change', {
            p_change: change as unknown as Json, p_void: cancellation as unknown as Json,
          });
          if (error) throw error;
          eventsPushed = true;
        },
      });
      if (tournamentEvents.length > 0) {
        const priorRejections = await getTournamentSyncRejections();
        const attemptedGames = new Set(tournamentEvents.map((event) => event.game_id));
        await database.localStorage.set(TOURNAMENT_REJECTIONS_KEY, JSON.stringify([
          ...priorRejections.filter((rejection) => !attemptedGames.has(rejection.gameId)),
          ...tournamentResult.rejections,
        ]));
      }
      clockHeld.push(...tournamentResult.held);
      await recordClockHeldEvents(clockHeld);
      await recordImportHeldGames(importHeld);
      for (const rejection of tournamentResult.rejections) {
        deferredErrors.push(`Tournament event ${rejection.sequenceNumber}: ${rejection.reason}`);
      }
      if (tournamentResult.retryGameIds.length > 0) {
        await reconcileSequenceNumbers(orderedCreatedEvents.filter((event) => tournamentResult.retryGameIds.includes(String(event.game_remote_id))), supabase);
        deferredErrors.push('Tournament event order changed on another device; queued for retry.');
      }

      // 4. Lineups — per-game whole-lineup replace, guarded by the conflict
      // policy in @baseball/shared (mobile wins live, LWW pre-game). Reuses
      // the dirty state computed during this cycle's pull; the deleted bucket
      // in `changes` carries only ids, not the game they belonged to, which
      // is why dirty detection lives in getDirtyLineupState.
      const { dirtyGameIds, localEditedAtMsByGame } = lineupDirty;
      const heldLineupIds = refusedGames.size === 0 ? [] : await getDirtyLineupRowIds(
        database,
        [...dirtyGameIds].filter((gameRemoteId) => refusedGames.has(gameRemoteId)),
      );
      for (const gameRemoteId of dirtyGameIds) {
        if (preparedTournamentLineups.has(gameRemoteId)) continue;
        if (refusedGames.has(gameRemoteId)) continue;
        try {
          const result = await pushLineupsForGame(
            supabase,
            database,
            gameRemoteId,
            localEditedAtMsByGame.get(gameRemoteId) ?? 0,
            withheldGuestIds,
          );
          if (result === 'skipped') skippedLineupGames.push(gameRemoteId);
        } catch (err) {
          deferredErrors.push(`lineup push game=${gameRemoteId}: ${describeSyncError(err)}`);
        }
      }

      // 5. Messages use stable IDs and duplicate-ignore inserts, so rejected
      // tournament queues cannot block delivery or duplicate messages on retry.
      const createdMessages = tableChanges.messages?.created ?? [];
      const heldMessageIds: string[] = [];
      if (createdMessages.length > 0) {
        const { data: { user } } = await supabase.auth.getUser();
        const { refusedIds, error } = await pushMessagesHoldingRefused(
          createdMessages.map((m) => offlineMessageRow(m, user?.id ?? '')),
          (rows) => supabase.from('messages').upsert(rows, { onConflict: 'id', ignoreDuplicates: true }),
        );
        if (error) throw error;
        const refused = new Set(refusedIds);
        heldMessageIds.push(...createdMessages.filter((m) => refused.has(String(m.remote_id))).map((m) => String(m.id)));
      }
      if (deferredErrors.length > 0) {
        throw new Error(`sync: deferred push failures — ${deferredErrors.join('; ')}`);
      }
      // Keep held and refused events (and the refused games' lineup edits)
      // unsynced so the next cycle offers them again.
      if (clockHeld.length === 0 && refusedEventIds.size === 0
        && heldLineupIds.length === 0 && heldOppLineupIds.length === 0 && heldMessageIds.length === 0) return;
      const heldIds = new Set([...clockHeld.map((event) => event.eventId), ...refusedEventIds]);
      return { experimentalRejectedIds: {
        game_events: orderedCreatedEvents
          .filter((event) => heldIds.has(String(event.remote_id)))
          .map((event) => String(event.id)),
        ...(heldLineupIds.length > 0 ? { game_lineups: heldLineupIds } : {}),
        ...(heldOppLineupIds.length > 0 ? { opponent_game_lineups: heldOppLineupIds } : {}),
        ...(heldMessageIds.length > 0 ? { messages: heldMessageIds } : {}),
      } };
    },

    // Runs after the pulled rows are applied and before push, so a push
    // failure cannot cause the joined teams to be backfilled again.
    onDidPullChanges: async () => {
      if (pulledTeamIds == null) return;
      // Notify before the save: the pulled rows are already applied, so the
      // joined team should appear even if storage fails. A persistent save
      // failure then costs a silent team-list reload per cycle, not a team
      // that never shows up.
      if (teamMembershipChanged) notifyTeamMembershipChange();
      try {
        await database.localStorage.set(KNOWN_TEAMS_KEY, JSON.stringify(pulledTeamIds));
      } catch (err) {
        console.warn('sync: could not record synced teams; they will be backfilled again', err);
      }
    },

    // Our pull is a timestamp window and cannot separate created from
    // updated, so it reports everything as `updated` (see pullChanges).
    sendCreatedAsUpdated: true,
    migrationsEnabledAtVersion: 1,
  });
  syncOk = true;

  // Converge games whose lineup push deferred to the server (LWW skip).
  // WatermelonDB marked their local rows synced, so replace them with the
  // server rows here. Never throw. On failure, re-dirty the game's local
  // rows so the retry survives app restarts via WDB's own _status markers
  // (re-dirtied rows re-enter the push path: LWW skips against the newer
  // server again → snapshot retried; in-progress games push mobile-wins,
  // which is the policy anyway). The in-memory pendingSnapshotGames set
  // covers the corner where the game has no local rows to re-dirty.
  const snapshotGames = new Set([...skippedLineupGames, ...pendingSnapshotGames]);
  for (const gameRemoteId of snapshotGames) {
    try {
      await applyServerLineupSnapshot(database, supabase, gameRemoteId);
      pendingSnapshotGames.delete(gameRemoteId);
    } catch (err) {
      pendingSnapshotGames.add(gameRemoteId);
      console.warn('sync: failed to apply server lineup snapshot; will retry', gameRemoteId, err);
      try {
        await redirtyLineupRows(gameRemoteId);
      } catch (redirtyErr) {
        console.warn('sync: failed to re-dirty lineup rows', gameRemoteId, redirtyErr);
      }
    }
  }
  } finally {
    // Reconcile game lifecycle transitions (scheduled → in_progress →
    // completed) against the server. Runs when the cycle succeeded OR when the
    // event push reached the server but a later deferred step (lineup/guest)
    // failed the cycle — game_events are pushed first, so a lineup error must
    // not starve start/finalize. Skipped only when the event push itself
    // failed (eventsPushed false and the cycle threw), so a game is never
    // finalized before its events reach the server. Never throws.
    if (syncOk || eventsPushed) {
      try {
        await reconcileGameLifecycle(supabase);
      } catch (err) {
        console.warn('sync: game lifecycle reconciliation failed; will retry', err);
      }
    }
  }
}

// Games this session has already confirmed as completed on the server —
// skipped on later scans to keep the per-cycle status query small. In-memory
// only: a restart re-confirms with one query (idempotent).
// Keyed by game, holding the session (activeLifecycleEvents' sessionByGame)
// that was confirmed: a game reset and scored again is a new session, so it
// is reconciled again instead of skipped until the app restarts.
const lifecycleReconciledGames = new Map<string, number>();

// Set once the missing-EXPO_PUBLIC_API_BASE_URL warning has fired, so a
// misconfigured build logs it once instead of once per sync cycle forever.
let warnedMissingApiBase = false;

// Consecutive finalize-call failures (non-2xx response or thrown fetch) per
// game id, since the last success. Reset to 0 (deleted) the moment a
// finalize call for that game succeeds. This is the signal that lets the UI
// tell "just needs time" (a handful of failures, or none yet) apart from
// "will never happen without a human" (failing every cycle for a while) —
// see `describeFinalizeStatus` in `./finalize-status`, which is what
// actually renders on that count.
const finalizeFailureCounts = new Map<string, number>();

// Game ids for which a finalize-call failure has already been logged once.
// Mirrors `warnedMissingApiBase`'s one-shot shape, but per-game rather than
// global: unlike the missing-config case (fixed only by a rebuild, i.e. a
// fresh process), a per-game HTTP/network failure can plausibly start
// succeeding again without a restart, so latching per-game rather than for
// the whole process still lets a *different* game's failures be seen, while
// stopping the identical warning from spamming every ~30s for the same one.
const warnedFinalizeFailureGames = new Set<string>();

/**
 * Consecutive finalize-call failures recorded for a game, for UI copy that
 * needs to distinguish "still waiting" from "stuck." 0 if no failures have
 * been recorded (either nothing attempted yet, or the last attempt for this
 * game succeeded).
 */
export function getFinalizeFailureCount(gameId: string): number {
  return finalizeFailureCounts.get(gameId) ?? 0;
}

/**
 * True when the app can reach the finalize endpoint at all.
 *
 * `apiBaseUrl` is normally omitted — real callers rely on the default, which
 * reads `EXPO_PUBLIC_API_BASE_URL`. Expo's babel preset inlines
 * `EXPO_PUBLIC_*` vars into a literal at build time, so a test process cannot
 * change `process.env.EXPO_PUBLIC_API_BASE_URL` and observe a different
 * result; the parameter exists so tests can exercise both branches directly.
 */
export function isFinalizeConfigured(
  apiBaseUrl: string | undefined = process.env.EXPO_PUBLIC_API_BASE_URL,
): boolean {
  return !!apiBaseUrl;
}

/**
 * Server-side game lifecycle reconciliation, run after each sync cycle.
 *
 * Stateless, idempotent scan of the local event log:
 *   - a (non-voided) local game_start for a game the server still has as
 *     'scheduled' → rpc fn_start_game (SECURITY DEFINER coach check);
 *   - a (non-voided) local game_end for a game the server has not completed
 *     → POST /api/games/:id/finalize (runs the same finalizeGame as the web
 *     End Game action: status/scores, dual-scorekeeper reconciliation,
 *     league snapshot recompute).
 *
 * The mobile app cannot write the games table (RLS) nor run the web's
 * TypeScript finalization, which is why both transitions go server-side.
 */
export async function reconcileGameLifecycle(
  supabase: ReturnType<typeof getSupabaseClient>,
  apiBaseUrl: string | undefined = process.env.EXPO_PUBLIC_API_BASE_URL,
): Promise<void> {
  const lifecycleEvents = await database
    .get<GameEvent>('game_events')
    .query(Q.where('event_type', Q.oneOf(LIFECYCLE_EVENT_TYPES)))
    .fetch();
  if (lifecycleEvents.length === 0) return;

  // Respect undo and resets: a voided game_start / game_end, or one from
  // before the game's last reset, must not transition the game.
  const { startedGames, endEventByGame, sessionByGame } = activeLifecycleEvents(lifecycleEvents);
  const sessionOf = (gameId: string) => sessionByGame.get(gameId) ?? -1;

  const candidates = [...new Set([...startedGames, ...endEventByGame.keys()])].filter(
    (id) => lifecycleReconciledGames.get(id) !== sessionOf(id),
  );
  // A game with events still held for a fast clock must not go final
  // without them.
  const blockedGames = new Set([
    ...(await getTournamentSyncRejections()).map((rejection) => rejection.gameId),
    ...(await getClockHeldEvents()).map((held) => held.gameId),
    ...refusedLifecycleGames,
  ]);
  if (candidates.length === 0) return;

  const { data: serverGames, error } = await supabase
    .from('games')
    .select('id, status, result_source')
    .in('id', candidates);
  if (error) {
    console.warn('sync: lifecycle status query failed', error);
    return;
  }

  let accessToken: string | null = null;

  for (const g of serverGames ?? []) {
    if (blockedGames.has(g.id)) continue;
    const status = g.status as string;

    // Terminal on the server — nothing left to reconcile this session. A
    // league game's row completed from the other team's book or by hand
    // (result_source set) is not: this team's own book still has to finalize
    // so the two books are compared.
    if (isServerGameSettled(status, g.result_source ?? null)) {
      lifecycleReconciledGames.set(g.id as string, sessionOf(g.id as string));
      continue;
    }

    if (status === 'scheduled' && startedGames.has(g.id as string)) {
      const { error: startErr } = await supabase.rpc('fn_start_game', {
        p_game_id: g.id as string,
      });
      if (startErr) {
        console.warn('sync: fn_start_game failed', g.id, describeSyncError(startErr));
        continue; // retry next cycle
      }
    }

    const endEvent = endEventByGame.get(g.id as string);
    if (!endEvent) continue;
    const { data: acceptedEnd, error: endError } = await supabase.from('game_events')
      .select('id').eq('id', endEvent.remoteId).maybeSingle();
    if (endError || !acceptedEnd) continue;

    if (!apiBaseUrl) {
      if (!warnedMissingApiBase) {
        warnedMissingApiBase = true;
        console.warn(
          'sync: EXPO_PUBLIC_API_BASE_URL is not set — completed games cannot finalize',
        );
      }
      continue;
    }
    if (accessToken === null) {
      const { data: sessionData } = await supabase.auth.getSession();
      accessToken = sessionData.session?.access_token ?? '';
      if (!accessToken) {
        console.warn('sync: no session token for game finalize; will retry');
        return;
      }
    }

    try {
      const payload = endEvent.payload as { homeScore?: number; awayScore?: number };
      const res = await fetch(`${apiBaseUrl}/api/games/${g.id}/finalize`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          homeScore: payload.homeScore ?? 0,
          awayScore: payload.awayScore ?? 0,
          inning: endEvent.inning,
          isTopOfInning: endEvent.isTopOfInning,
          deviceId: endEvent.deviceId,
        }),
      });
      if (res.ok) {
        lifecycleReconciledGames.set(g.id as string, sessionOf(g.id as string));
        finalizeFailureCounts.delete(g.id as string);
        warnedFinalizeFailureGames.delete(g.id as string);
      } else {
        const gameKey = g.id as string;
        finalizeFailureCounts.set(gameKey, (finalizeFailureCounts.get(gameKey) ?? 0) + 1);
        if (!warnedFinalizeFailureGames.has(gameKey)) {
          warnedFinalizeFailureGames.add(gameKey);
          const body = await res.text().catch(() => '');
          reportClientError('finalize.failed', new Error(`Finalize failed (${res.status})`), {
            gameId: gameKey,
            details: { status: res.status, body: body.slice(0, 500) },
          });
          console.warn(
            'sync: finalize call failed; will retry silently after this first warning',
            gameKey,
            res.status,
            body,
          );
        }
      }
    } catch (err) {
      const gameKey = g.id as string;
      finalizeFailureCounts.set(gameKey, (finalizeFailureCounts.get(gameKey) ?? 0) + 1);
      if (!warnedFinalizeFailureGames.has(gameKey)) {
        warnedFinalizeFailureGames.add(gameKey);
        reportClientError('finalize.failed', err, { gameId: gameKey });
        console.warn(
          'sync: finalize call errored; will retry silently after this first warning',
          gameKey,
          err,
        );
      }
    }
  }
}

/**
 * Whether the server holds a game as done with, so the lifecycle scan has
 * nothing left to send: cancelled, or completed as the team's own finished
 * book. A league game row completed by a written result (`result_source`
 * 'paired' / 'manual') still needs this team's book finalized.
 */
function isServerGameSettled(status: string, resultSource: string | null): boolean {
  if (resultSource !== null) return false;
  return status === 'cancelled' || isFinishedBook({ status, result_source: resultSource });
}

/** What this phone knows about a game it may be scoring. */
export interface LocalPlayState {
  status: string;
  homeScore: number;
  awayScore: number;
  currentInning: number;
  isTopOfInning: boolean;
  outs: number;
  /**
   * Any event for this game on the device, synced or not. A written result
   * lands only on a row with no events, so these are this team's own book.
   */
  hasEvents: boolean;
}

type PulledGameRow = {
  status: unknown;
  home_score: unknown;
  away_score: unknown;
  current_inning: unknown;
  is_top_of_inning: unknown;
  outs: unknown;
  result_source: unknown;
};

/**
 * A league game's result written onto this team's row (from the other team's
 * book, or by hand) lands only while the server row has no events, but this
 * phone may already be scoring the game offline. While the local game is in
 * progress or has any events of its own (unsynced, or synced but not yet
 * finalized), keep its status, score and inning state; the result clears once
 * this book is finalized.
 */
export function keepLocalPlayOverWrittenResult<T extends PulledGameRow>(
  pulled: T,
  local: LocalPlayState | undefined,
): T {
  if (pulled.result_source == null || !local) return pulled;
  if (local.status !== 'in_progress' && !local.hasEvents) return pulled;
  return {
    ...pulled,
    status: local.status,
    home_score: local.homeScore,
    away_score: local.awayScore,
    current_inning: local.currentInning,
    is_top_of_inning: local.isTopOfInning,
    outs: local.outs,
  };
}

/** Local play state of the given games, for keepLocalPlayOverWrittenResult. */
export async function loadLocalPlayState(
  gameRemoteIds: string[],
): Promise<Map<string, LocalPlayState>> {
  const states = new Map<string, LocalPlayState>();
  if (gameRemoteIds.length === 0) return states;
  const games = await database
    .get<Game>('games')
    .query(Q.where('remote_id', Q.oneOf(gameRemoteIds)))
    .fetch();
  // A count per game rather than the events themselves: a finished book is
  // hundreds of rows, and only whether any exist matters.
  const eventCounts = await Promise.all(
    games.map((game) =>
      database
        .get<GameEvent>('game_events')
        .query(Q.where('game_remote_id', game.remoteId))
        .fetchCount(),
    ),
  );
  games.forEach((game, index) => {
    states.set(game.remoteId, {
      status: game.status,
      homeScore: game.homeScore,
      awayScore: game.awayScore,
      currentInning: game.currentInning,
      isTopOfInning: game.isTopOfInning,
      outs: game.outs,
      hasEvents: eventCounts[index] > 0,
    });
  });
  return states;
}

/**
 * Mark a game's synced local lineup rows as locally modified so a failed
 * server-snapshot convergence is retried on future cycles even across app
 * restarts (the in-memory retry set alone would be lost).
 */
async function redirtyLineupRows(gameRemoteId: string): Promise<void> {
  const rows = await database
    .get<GameLineup>('game_lineups')
    .query(Q.where('game_remote_id', gameRemoteId))
    .fetch();
  const syncedRows = rows.filter((row) => row.syncStatus === 'synced');
  if (syncedRows.length === 0) return;
  await database.write(async () => {
    await database.batch(
      ...syncedRows.map((row) =>
        row.prepareUpdate((r) => {
          // Raw escape hatch: flip the sync status without changing values,
          // so the row re-enters the dirty set the push path scans.
          r._raw._status = 'updated';
        }),
      ),
    );
  });
}

// ─── mapping helpers ─────────────────────────────────────────────────────────

export function mapGame(
  r: Record<string, unknown>,
  tournamentSettingsById: ReadonlyMap<string, unknown>,
) {
  const tournamentId = typeof r.tournament_id === 'string' ? r.tournament_id : null;
  const frozenSettings = r.scoring_settings_snapshot ?? null;
  const tournamentSettings = tournamentId
    ? (frozenSettings ?? tournamentSettingsById.get(tournamentId) ?? null)
    : null;
  return {
    id: r.id,
    remote_id: r.id,
    season_id: r.season_id,
    team_id: r.team_id,
    // Coerce TBD opponents (NULL on the server) to '' so the WatermelonDB
    // schema can keep its required-string column. Display sites render an
    // empty value as 'TBD'.
    opponent_name: r.opponent_name ?? '',
    opponent_team_id: r.opponent_team_id ?? null,
    scheduled_at: new Date(r.scheduled_at as string).getTime(),
    time_zone: typeof r.time_zone === 'string' ? r.time_zone : null,
    location_type: r.location_type,
    neutral_home_team: r.neutral_home_team ?? null,
    venue_name: r.venue_name ?? null,
    status: r.status,
    home_score: r.home_score,
    away_score: r.away_score,
    current_inning: r.current_inning,
    is_top_of_inning: r.is_top_of_inning,
    outs: r.outs,
    tournament_id: tournamentId,
    tournament_scoring_settings:
      tournamentSettings == null ? null : JSON.stringify(tournamentSettings),
    tournament_rules_version:
      tournamentSettings == null ? null : TOURNAMENT_SCORING_RULES_VERSION,
    league_game_id: r.league_game_id ?? null,
    result_source: r.result_source ?? null,
    synced_at: Date.now(),
  };
}

function mapGameEvent(r: Record<string, unknown>) {
  return {
    id: r.id,
    remote_id: r.id,
    game_id: null,       // Will be resolved by WDB join on game_remote_id
    game_remote_id: r.game_id,
    sequence_number: r.sequence_number,
    event_type: r.event_type,
    inning: r.inning,
    is_top_of_inning: r.is_top_of_inning,
    payload: JSON.stringify(r.payload),
    occurred_at: new Date(r.occurred_at as string).getTime(),
    created_by: r.created_by,
    device_id: r.device_id,
    synced_at: Date.now(),
  };
}

function mapPlayer(r: Record<string, unknown>) {
  return {
    id: r.id,
    remote_id: r.id,
    team_id: r.team_id ?? null,   // NULL for guest-only identities
    first_name: r.first_name,
    last_name: r.last_name,
    jersey_number: r.jersey_number ?? null,
    primary_position: r.primary_position ?? null,
    bats: r.bats ?? null,
    throws: r.throws ?? null,
    is_active: r.is_active,
    is_guest_only: r.is_guest_only ?? false,
    synced_at: Date.now(),
  };
}

function mapGameLineup(r: Record<string, unknown>) {
  return {
    id: r.id,
    remote_id: r.id,
    game_remote_id: r.game_id,
    player_remote_id: r.player_id,
    batting_order: r.batting_order ?? null,
    starting_position: r.starting_position ?? null,
    is_starter: r.is_starter,
    is_guest: r.is_guest,
    guest_display_name: r.guest_display_name ?? null,
    count_toward_stats: r.count_toward_stats,
    updated_at: new Date(r.updated_at as string).getTime(),
    synced_at: Date.now(),
  };
}

function mapLeaguePlayer(r: Record<string, unknown>) {
  // Composite server PK flattened into the WDB record id; local creation
  // uses the same form (leaguePlayerRecordId) so upsert echoes merge by id.
  return {
    id: `${r.league_id}:${r.player_id}`,
    league_id: r.league_id,
    player_remote_id: r.player_id,
    registered_at: new Date(r.registered_at as string).getTime(),
    synced_at: Date.now(),
  };
}

export function mapOpponentPlayer(r: Record<string, unknown>) {
  return {
    id: r.id,
    remote_id: r.id,
    opponent_team_id: r.opponent_team_id,
    first_name: r.first_name,
    last_name: r.last_name,
    // Server column is text; coerce so a numeric-looking jersey still lands
    // in a string column rather than tripping WatermelonDB's sanitizer.
    jersey_number: r.jersey_number == null ? null : String(r.jersey_number),
    primary_position: r.primary_position ?? null,
    is_active: r.is_active ?? true,
    linked_player_id: r.linked_player_id ?? null,
    placeholder_game_id: r.placeholder_game_id ?? null,
    is_fill_in: r.is_fill_in ?? false,
    updated_at: r.updated_at ? new Date(r.updated_at as string).getTime() : Date.now(),
    synced_at: Date.now(),
  };
}

function mapOpponentGameLineup(r: Record<string, unknown>) {
  return {
    id: r.id,
    remote_id: r.id,
    game_remote_id: r.game_id,
    opponent_player_remote_id: r.opponent_player_id,
    batting_order: r.batting_order ?? null,
    starting_position: r.starting_position ?? null,
    is_starter: r.is_starter ?? true,
    // No updated_at server-side — this column is device bookkeeping, so
    // stamp it at pull time.
    updated_at: Date.now(),
    synced_at: Date.now(),
  };
}

function mapChannel(r: Record<string, unknown>) {
  // channel_members is filtered to the current user in the pull query
  const members = (r.channel_members as Array<{ can_post: boolean }>) ?? [];
  return {
    id: r.id,
    remote_id: r.id,
    team_id: r.team_id,
    channel_type: r.channel_type,
    name: r.name ?? null,
    description: r.description ?? null,
    can_post: members[0]?.can_post ?? false,
    synced_at: Date.now(),
  };
}

function mapMessage(r: Record<string, unknown>) {
  const profile = r.user_profiles as { first_name: string; last_name: string } | null;
  return {
    id: r.id,
    remote_id: r.id,
    channel_id: null,   // Resolved by WDB join on channel_remote_id
    channel_remote_id: r.channel_id,
    sender_id: r.sender_id,
    sender_name: profile ? `${profile.first_name} ${profile.last_name}` : null,
    body: r.body,
    parent_id: r.parent_id ?? null,
    is_pinned: r.is_pinned,
    created_at: new Date(r.created_at as string).getTime(),
    synced_at: Date.now(),
  };
}

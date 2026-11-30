import type { SupabaseClient } from '@supabase/supabase-js';
import tzLookup from '@photostructure/tz-lookup';
import {
  createPlayingFieldInputSchema,
  fieldDisplayName,
  isValidTimeZone,
  listPlayingFieldsInputSchema,
  playingFieldIdInputSchema,
  updatePlayingFieldInputSchema,
  utcToZonedDateTime,
  zonedDateTimeToUtc,
} from '@baseball/shared';
import { IN_CHUNK_SIZE, inChunks } from '../chunked-in';
import { authorizeLeagueStaff } from '../league-admin/authorize';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '../result';

/**
 * A league's saved playing fields. A field belongs to the league's organization
 * when it has one (shared by every league of it), otherwise to the league. Any
 * league staff list; league admins create, edit and deactivate. Called by the
 * web league and organization Fields pages and the league game and schedule
 * services (no mobile route manages fields yet).
 */

const ADMIN_ONLY = 'Only league admins can change playing fields.';
const OVERLAP_MESSAGE = 'Changing the time zone would make games overlap.';
const FIELD_COLUMNS =
  'id, organization_id, league_id, name, park_name, address, latitude, longitude, place_id, time_zone, notes, is_active';

export interface PlayingField {
  id: string;
  name: string;
  parkName: string | null;
  displayName: string;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  placeId: string | null;
  timeZone: string;
  notes: string | null;
  isActive: boolean;
  sharedWithOrganization: boolean;
}

type FieldOwner = { organization_id: string } | { league_id: string };

interface FieldRow {
  id: string;
  organization_id: string | null;
  league_id: string | null;
  name: string;
  park_name: string | null;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  place_id: string | null;
  time_zone: string;
  notes: string | null;
  is_active: boolean;
}

function toPlayingField(row: FieldRow): PlayingField {
  return {
    id: row.id,
    name: row.name,
    parkName: row.park_name,
    displayName: fieldDisplayName({ name: row.name, parkName: row.park_name }),
    address: row.address,
    latitude: row.latitude,
    longitude: row.longitude,
    placeId: row.place_id,
    timeZone: row.time_zone,
    notes: row.notes,
    isActive: row.is_active,
    sharedWithOrganization: row.organization_id !== null,
  };
}

function failed<T>(
  action: string,
  context: string,
  actorUserId: string,
  error: unknown,
): ServiceResult<T> {
  console.error(`[playing-fields] ${action} failed ${context} actor=${actorUserId}:`, error);
  return serviceError('failed', 'Something went wrong. Please try again.');
}

function errorCode(error: unknown): string | undefined {
  return (error as { code?: string } | null)?.code;
}

function ownerColumn(owner: FieldOwner): { column: 'organization_id' | 'league_id'; id: string } {
  return 'organization_id' in owner
    ? { column: 'organization_id', id: owner.organization_id }
    : { column: 'league_id', id: owner.league_id };
}

/** Who owns the fields a league uses: its organization when it has one, else the league. */
export async function fieldOwnerForLeague(
  db: SupabaseClient,
  leagueId: string,
): Promise<FieldOwner | null> {
  const { data, error } = await db
    .from('leagues')
    .select('organization_id')
    .eq('id', leagueId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const organizationId = (data as { organization_id: string | null }).organization_id;
  return organizationId ? { organization_id: organizationId } : { league_id: leagueId };
}

/** The field if this league may use it and it is active. */
export async function loadUsableField(
  db: SupabaseClient,
  leagueId: string,
  fieldId: string,
): Promise<PlayingField | null> {
  const owner = await fieldOwnerForLeague(db, leagueId);
  if (!owner) return null;
  const { column, id } = ownerColumn(owner);
  const { data, error } = await db
    .from('playing_fields')
    .select(FIELD_COLUMNS)
    .eq('id', fieldId)
    .eq(column, id)
    .eq('is_active', true)
    .maybeSingle();
  if (error) throw error;
  return data ? toPlayingField(data as FieldRow) : null;
}

/** The venue's zone from its coordinates, else the browser's; null when neither is known. */
function resolveFieldTimeZone(
  latitude: number | null,
  longitude: number | null,
  browserTimeZone: string | null | undefined,
): string | null {
  if (latitude !== null && longitude !== null) {
    try {
      return tzLookup(latitude, longitude);
    } catch (error) {
      console.error('[playing-fields] time zone lookup failed', { latitude, longitude, error });
    }
  }
  return isValidTimeZone(browserTimeZone) ? browserTimeZone : null;
}

// ── List ─────────────────────────────────────────────────────────────────────

export async function listPlayingFields(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ fields: PlayingField[]; sharedWithOrganization: boolean }>> {
  const parsed = listPlayingFieldsInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { leagueId, includeInactive } = parsed.data;

  const access = await authorizeLeagueStaff(db, actorUserId, leagueId, { requireAdmin: false });
  if (!access.ok) return access;

  try {
    const owner = await fieldOwnerForLeague(db, leagueId);
    if (!owner) return serviceError('not_found', 'League not found.');
    const { column, id } = ownerColumn(owner);
    let query = db.from('playing_fields').select(FIELD_COLUMNS).eq(column, id);
    if (!includeInactive) query = query.eq('is_active', true);
    const { data, error } = await query.order('name', { ascending: true });
    if (error) throw error;
    return serviceOk({
      fields: ((data ?? []) as FieldRow[]).map(toPlayingField),
      sharedWithOrganization: 'organization_id' in owner,
    });
  } catch (error) {
    return failed('listPlayingFields', `league=${leagueId}`, actorUserId, error);
  }
}

// ── Create ───────────────────────────────────────────────────────────────────

export async function createPlayingField(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ fieldId: string }>> {
  const parsed = createPlayingFieldInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const input = parsed.data;

  const access = await authorizeLeagueStaff(db, actorUserId, input.leagueId, {
    requireAdmin: true,
    forbiddenMessage: ADMIN_ONLY,
  });
  if (!access.ok) return access;

  try {
    const owner = await fieldOwnerForLeague(db, input.leagueId);
    if (!owner) return serviceError('not_found', 'League not found.');

    const timeZone = resolveFieldTimeZone(
      input.latitude ?? null,
      input.longitude ?? null,
      input.browserTimeZone,
    );
    if (!timeZone)
      return serviceError('invalid', 'Pick the address from the list or set a time zone.');

    const { data, error } = await db
      .from('playing_fields')
      .insert({
        ...owner,
        name: input.name,
        park_name: input.parkName ?? null,
        address: input.address ?? null,
        latitude: input.latitude ?? null,
        longitude: input.longitude ?? null,
        place_id: input.placeId ?? null,
        time_zone: timeZone,
        notes: input.notes ?? null,
        created_by: actorUserId,
      })
      .select('id')
      .single();
    if (errorCode(error) === '23505')
      return serviceError('conflict', 'A field with that name already exists.');
    if (error || !data) throw error ?? new Error('playing_fields insert returned no row');
    return serviceOk({ fieldId: (data as { id: string }).id });
  } catch (error) {
    return failed('createPlayingField', `league=${input.leagueId}`, actorUserId, error);
  }
}

// ── Deactivate ───────────────────────────────────────────────────────────────

export async function deactivatePlayingField(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ fieldId: string }>> {
  const parsed = playingFieldIdInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { leagueId, fieldId } = parsed.data;
  const context = `league=${leagueId} field=${fieldId}`;

  const access = await authorizeLeagueStaff(db, actorUserId, leagueId, {
    requireAdmin: true,
    forbiddenMessage: ADMIN_ONLY,
  });
  if (!access.ok) return access;

  try {
    const field = await loadUsableField(db, leagueId, fieldId);
    if (!field) return serviceError('not_found', 'Field not found.');

    // An organization field is shared, so count the games of every league on it.
    const { data: upcoming, error: upcomingError } = await db
      .from('league_games')
      .select('id')
      .eq('field_id', fieldId)
      .eq('status', 'scheduled')
      .gt('scheduled_at', new Date().toISOString());
    if (upcomingError) throw upcomingError;
    const count = (upcoming ?? []).length;
    if (count > 0) {
      const games = count === 1 ? '1 scheduled game' : `${count} scheduled games`;
      return serviceError('conflict', `This field has ${games}. Move or cancel them first.`);
    }

    const { error } = await db
      .from('playing_fields')
      .update({ is_active: false })
      .eq('id', fieldId);
    if (error) throw error;
    return serviceOk({ fieldId });
  } catch (error) {
    return failed('deactivatePlayingField', context, actorUserId, error);
  }
}

// ── Update ───────────────────────────────────────────────────────────────────

interface FieldGameRow {
  id: string;
  status: string;
  scheduled_at: string;
  ends_at: string;
  duration_minutes: number;
  time_zone: string | null;
  home_team_id: string;
  away_team_id: string;
  home_game_id: string | null;
  away_game_id: string | null;
}

/** A scheduled game on the field that the edit rewrites, with its new start when the zone changes. */
interface MovedGame {
  game: FieldGameRow;
  newScheduledAt: string;
  newTimeZone: string;
}

/** Rows asked for per request; the server may cap lower, so paging goes by rows received. */
const PAGE_SIZE = 1000;

const GAME_COLUMNS =
  'id, status, scheduled_at, ends_at, duration_minutes, time_zone, home_team_id, away_team_id, home_game_id, away_game_id';

type VenueFields = ReturnType<typeof venueFields>;

function venueFields(field: {
  name: string;
  park_name: string | null;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  place_id: string | null;
}) {
  return {
    venue_name: fieldDisplayName({ name: field.name, parkName: field.park_name }),
    address: field.address,
    latitude: field.latitude,
    longitude: field.longitude,
    place_id: field.place_id,
  };
}

function teamGameIds(game: FieldGameRow): string[] {
  return [game.home_game_id, game.away_game_id].filter((id): id is string => id !== null);
}

function overlapsInTime(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && bStart < aEnd;
}

/**
 * Every non-cancelled league game on the field, whichever league of the owner it
 * belongs to, read a page at a time so a busy shared field is never cut short. Each
 * page starts after the rows already received and the read stops at an empty page,
 * so a server row cap below the page size hides nothing.
 */
async function loadFieldGames(db: SupabaseClient, fieldId: string): Promise<FieldGameRow[]> {
  const rows: FieldGameRow[] = [];
  for (let from = 0; ; ) {
    const { data, error } = await db
      .from('league_games')
      .select(GAME_COLUMNS)
      .eq('field_id', fieldId)
      .neq('status', 'cancelled')
      .order('id', { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    const page = (data ?? []) as FieldGameRow[];
    if (page.length === 0) return rows;
    rows.push(...page);
    from += page.length;
  }
}

/**
 * The scheduled games neither team has started: the ones an edit may rewrite. A
 * league game counts as not started only while both team `games` rows exist and
 * are still 'scheduled' (a started, finished, postponed, cancelled or deleted
 * row has left it).
 */
async function rewritableGames(
  db: SupabaseClient,
  fieldGames: FieldGameRow[],
): Promise<FieldGameRow[]> {
  const scheduled = fieldGames.filter(
    (game) =>
      game.status === 'scheduled' && game.home_game_id !== null && game.away_game_id !== null,
  );
  const gameIds = scheduled.flatMap(teamGameIds);
  const rows = await inChunks(gameIds, IN_CHUNK_SIZE, async (chunk) => {
    const { data, error } = await db.from('games').select('id, status').in('id', chunk);
    if (error) throw error;
    return (data ?? []) as { id: string; status: string }[];
  });
  const started = new Set(rows.filter((row) => row.status !== 'scheduled').map((row) => row.id));
  return scheduled.filter((game) => !teamGameIds(game).some((id) => started.has(id)));
}

/** Keep each game's local clock time when the field's zone changes. */
function moveGames(games: FieldGameRow[], fromZone: string, toZone: string): MovedGame[] {
  return games.map((game) => {
    if (fromZone === toZone)
      return { game, newScheduledAt: game.scheduled_at, newTimeZone: toZone };
    const gameZone = game.time_zone ?? fromZone;
    const local = utcToZonedDateTime(game.scheduled_at, gameZone);
    return {
      game,
      newScheduledAt: zonedDateTimeToUtc(local.date, local.time, toZone),
      newTimeZone: toZone,
    };
  });
}

/** True when a moved game would land on another game on the field, or on one of its teams' other games. */
async function movedGamesOverlap(
  db: SupabaseClient,
  moved: MovedGame[],
  fieldGames: FieldGameRow[],
): Promise<boolean> {
  const movedById = new Map(moved.map((m) => [m.game.id, m]));
  const startOf = (game: FieldGameRow) =>
    Date.parse(movedById.get(game.id)?.newScheduledAt ?? game.scheduled_at);
  const endOf = (game: FieldGameRow) => startOf(game) + game.duration_minutes * 60_000;

  for (const { game } of moved) {
    for (const other of fieldGames) {
      if (
        other.id !== game.id &&
        overlapsInTime(startOf(game), endOf(game), startOf(other), endOf(other))
      )
        return true;
    }
  }

  // Only the teams' games that could touch a moved game's new time; the field's own games
  // are already in hand.
  const teamIds = [...new Set(moved.flatMap(({ game }) => [game.home_team_id, game.away_team_id]))];
  const earliestStart = Math.min(...moved.map(({ game }) => startOf(game)));
  const latestEnd = Math.max(...moved.map(({ game }) => endOf(game)));
  const { data, error } = await db
    .from('league_games')
    .select(GAME_COLUMNS)
    .or(`home_team_id.in.(${teamIds.join(',')}),away_team_id.in.(${teamIds.join(',')})`)
    .neq('status', 'cancelled')
    .lt('scheduled_at', new Date(latestEnd).toISOString())
    .gt('ends_at', new Date(earliestStart).toISOString());
  if (error) throw error;
  const teamGames = new Map<string, FieldGameRow>();
  for (const game of [...fieldGames, ...((data ?? []) as FieldGameRow[])])
    teamGames.set(game.id, game);

  for (const { game } of moved) {
    for (const other of teamGames.values()) {
      if (other.id === game.id) continue;
      const sharesTeam = [other.home_team_id, other.away_team_id].some(
        (team) => team === game.home_team_id || team === game.away_team_id,
      );
      if (sharesTeam && overlapsInTime(startOf(game), endOf(game), startOf(other), endOf(other)))
        return true;
    }
  }
  return false;
}

/** Writes in an order that cannot collide mid-way: later games first when moving later, else earlier first. */
function inWriteOrder(moved: MovedGame[]): MovedGame[] {
  const shift = moved.reduce(
    (sum, m) => sum + Date.parse(m.newScheduledAt) - Date.parse(m.game.scheduled_at),
    0,
  );
  return [...moved].sort((a, b) => {
    const byStart = Date.parse(a.game.scheduled_at) - Date.parse(b.game.scheduled_at);
    return shift > 0 ? -byStart : byStart;
  });
}

/**
 * Best-effort undo after a failed write: the field columns the edit wrote, then
 * the games already rewritten, last-written first, so a game moving back never
 * lands on the slot an earlier one still holds. Separate requests, not one
 * transaction: a failed step is logged and the rest still run.
 */
async function restoreField(
  db: SupabaseClient,
  fieldId: string,
  previous: FieldRow,
  fieldChanges: Record<string, unknown>,
  before: VenueFields,
  written: MovedGame[],
  context: string,
): Promise<void> {
  const log = (step: string, error: unknown) => {
    if (error) console.error(`[playing-fields] restore ${step} failed ${context}:`, error);
  };
  try {
    const columns = Object.fromEntries(
      Object.keys(fieldChanges).map((column) => [column, previous[column as keyof FieldRow]]),
    );
    log('field', (await db.from('playing_fields').update(columns).eq('id', fieldId)).error);
    for (const { game } of [...written].reverse()) {
      const leagueChanges = {
        venue_name: before.venue_name,
        scheduled_at: game.scheduled_at,
        time_zone: game.time_zone,
      };
      log(
        'league game',
        (await db.from('league_games').update(leagueChanges).eq('id', game.id)).error,
      );
      const gameIds = teamGameIds(game);
      if (gameIds.length > 0) {
        const gameChanges = {
          ...before,
          scheduled_at: game.scheduled_at,
          time_zone: game.time_zone,
        };
        log('games', (await db.from('games').update(gameChanges).in('id', gameIds)).error);
      }
    }
  } catch (error) {
    log('step', error);
  }
}

/** The field columns an update request names, with the values it gives them. */
function suppliedFieldColumns(
  input: {
    name?: string;
    parkName?: string | null;
    address?: string | null;
    latitude?: number | null;
    longitude?: number | null;
    placeId?: string | null;
    notes?: string | null;
  },
  next: Record<
    'name' | 'park_name' | 'address' | 'latitude' | 'longitude' | 'place_id' | 'notes',
    unknown
  >,
): Record<string, unknown> {
  const supplied: [keyof typeof input, keyof typeof next][] = [
    ['name', 'name'],
    ['parkName', 'park_name'],
    ['address', 'address'],
    ['latitude', 'latitude'],
    ['longitude', 'longitude'],
    ['placeId', 'place_id'],
    ['notes', 'notes'],
  ];
  return Object.fromEntries(
    supplied
      .filter(([inputKey]) => input[inputKey] !== undefined)
      .map(([, column]) => [column, next[column]]),
  );
}

export async function updatePlayingField(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ fieldId: string }>> {
  const parsed = updatePlayingFieldInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const input = parsed.data;
  const { leagueId, fieldId } = input;
  const context = `league=${leagueId} field=${fieldId}`;

  const access = await authorizeLeagueStaff(db, actorUserId, leagueId, {
    requireAdmin: true,
    forbiddenMessage: ADMIN_ONLY,
  });
  if (!access.ok) return access;

  let previous: FieldRow | null = null;
  let before: VenueFields | null = null;
  let fieldChanges: Record<string, unknown> = {};
  let fieldWritten = false;
  const written: MovedGame[] = [];
  try {
    const current = await loadUsableField(db, leagueId, fieldId);
    if (!current) return serviceError('not_found', 'Field not found.');
    previous = {
      id: current.id,
      organization_id: null,
      league_id: null,
      name: current.name,
      park_name: current.parkName,
      address: current.address,
      latitude: current.latitude,
      longitude: current.longitude,
      place_id: current.placeId,
      time_zone: current.timeZone,
      notes: current.notes,
      is_active: current.isActive,
    };
    before = venueFields(previous);

    const next = {
      name: input.name ?? current.name,
      park_name: input.parkName === undefined ? current.parkName : input.parkName,
      address: input.address === undefined ? current.address : input.address,
      latitude: input.latitude === undefined ? current.latitude : input.latitude,
      longitude: input.longitude === undefined ? current.longitude : input.longitude,
      place_id: input.placeId === undefined ? current.placeId : input.placeId,
      notes: input.notes === undefined ? current.notes : input.notes,
    };
    // Only coordinates move a field's zone. Without them it keeps its zone: games of every
    // league sharing the field are in it, so the editor's browser zone is never used here.
    const nextTimeZone =
      resolveFieldTimeZone(next.latitude, next.longitude, null) ??
      (current.timeZone || resolveFieldTimeZone(null, null, input.browserTimeZone)) ??
      current.timeZone;
    const zoneChanged = nextTimeZone !== current.timeZone;
    const after = venueFields(next);
    const venueChanged = (Object.keys(after) as (keyof VenueFields)[]).some(
      (key) => after[key] !== before?.[key],
    );

    // Decide everything before writing: which games change, and whether the new times collide.
    let moved: MovedGame[] = [];
    if (venueChanged || zoneChanged) {
      const fieldGames = await loadFieldGames(db, fieldId);
      moved = moveGames(await rewritableGames(db, fieldGames), current.timeZone, nextTimeZone);
      if (zoneChanged && moved.length > 0 && (await movedGamesOverlap(db, moved, fieldGames))) {
        return serviceError('conflict', OVERLAP_MESSAGE);
      }
    }

    // Only the columns the request supplied, and the zone when it moved or the request gave
    // coordinates: an unchanged column written from this snapshot could undo another admin's
    // edit made since it was read.
    fieldChanges = suppliedFieldColumns(input, next);
    if (zoneChanged || input.latitude !== undefined || input.longitude !== undefined) {
      fieldChanges.time_zone = nextTimeZone;
    }
    if (Object.keys(fieldChanges).length === 0) return serviceOk({ fieldId });
    const { error: fieldError } = await db
      .from('playing_fields')
      .update(fieldChanges)
      .eq('id', fieldId);
    if (errorCode(fieldError) === '23505')
      return serviceError('conflict', 'A field with that name already exists.');
    if (fieldError) throw fieldError;
    fieldWritten = true;

    for (const move of inWriteOrder(moved)) {
      const leagueChanges: Record<string, unknown> = { venue_name: after.venue_name };
      const gameChanges: Record<string, unknown> = { ...after };
      if (zoneChanged) {
        for (const changes of [leagueChanges, gameChanges]) {
          changes.scheduled_at = move.newScheduledAt;
          changes.time_zone = move.newTimeZone;
        }
      }
      written.push(move);
      const { error: leagueGameError } = await db
        .from('league_games')
        .update(leagueChanges)
        .eq('id', move.game.id);
      if (leagueGameError) throw leagueGameError;
      const gameIds = teamGameIds(move.game);
      if (gameIds.length > 0) {
        const { error: gamesError } = await db.from('games').update(gameChanges).in('id', gameIds);
        if (gamesError) throw gamesError;
      }
    }
    return serviceOk({ fieldId });
  } catch (error) {
    if (fieldWritten && previous && before)
      await restoreField(db, fieldId, previous, fieldChanges, before, written, context);
    if (errorCode(error) === '23P01') return serviceError('conflict', OVERLAP_MESSAGE);
    return failed('updatePlayingField', context, actorUserId, error);
  }
}

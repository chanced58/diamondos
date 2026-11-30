import type { SupabaseClient } from '@supabase/supabase-js';
import tzLookup from '@photostructure/tz-lookup';
import {
  createPlayingFieldInputSchema,
  fieldDisplayName,
  isValidTimeZone,
  listPlayingFieldsInputSchema,
  playingFieldIdInputSchema,
  updatePlayingFieldInputSchema,
} from '@baseball/shared';
import { authorizeLeagueStaff } from '../league-admin/authorize';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '../result';
import { concurrentWriteRefusal } from '../write-conflict';

/**
 * A league's saved playing fields. A field belongs to the league's organization
 * when it has one (shared by every league of it), otherwise to the league. Any
 * league staff list; league admins create, edit and deactivate. An edit and a
 * deactivation each run in one database function (`update_playing_field`,
 * `deactivate_playing_field`) that locks the field, so the field's scheduled
 * games follow an edit in the same transaction and no game is booked onto a
 * field while it is turned off. Called by the web league and organization
 * Fields pages and the league game and schedule services (no mobile route
 * manages fields yet).
 */

const ADMIN_ONLY = 'Only league admins can change playing fields.';
const OVERLAP_MESSAGE = 'Changing the time zone would make games overlap.';
const FIELD_NOT_FOUND = 'Field not found.';
const DUPLICATE_NAME = 'A field with that name already exists.';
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

function errorHint(error: unknown): string | undefined {
  return (error as { hint?: string } | null)?.hint;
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
    if (errorCode(error) === '23505') return serviceError('conflict', DUPLICATE_NAME);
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
    if (!field) return serviceError('not_found', FIELD_NOT_FOUND);

    // Counts the future games of every league on the field (an organization field is shared)
    // under the field's lock, so none is booked between the count and the deactivation.
    const { data, error } = await db.rpc('deactivate_playing_field', { p_field_id: fieldId });
    if (errorHint(error) === 'field_not_found') return serviceError('not_found', FIELD_NOT_FOUND);
    const concurrent = concurrentWriteRefusal<{ fieldId: string }>(error);
    if (concurrent) return concurrent;
    if (error) throw error;
    const outcome = data as { deactivated?: boolean; scheduled_games?: number } | null;
    if (outcome?.deactivated !== true) {
      const count = outcome?.scheduled_games ?? 0;
      const games = count === 1 ? '1 scheduled game' : `${count} scheduled games`;
      return serviceError('conflict', `This field has ${games}. Move or cancel them first.`);
    }
    return serviceOk({ fieldId });
  } catch (error) {
    return failed('deactivatePlayingField', context, actorUserId, error);
  }
}

// ── Update ───────────────────────────────────────────────────────────────────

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

  try {
    const current = await loadUsableField(db, leagueId, fieldId);
    if (!current) return serviceError('not_found', FIELD_NOT_FOUND);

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

    // Only the columns the request supplied, and the zone when it moved or the request gave
    // coordinates: an unchanged column written from this snapshot could undo another admin's
    // edit made since it was read.
    const fieldChanges = suppliedFieldColumns(input, next);
    if (
      nextTimeZone !== current.timeZone ||
      input.latitude !== undefined ||
      input.longitude !== undefined
    ) {
      fieldChanges.time_zone = nextTimeZone;
    }
    if (Object.keys(fieldChanges).length === 0) return serviceOk({ fieldId });

    // One transaction: the field, then its scheduled games' venue and (on a zone change) their
    // start, kept at the same local clock time; refused whole when moved games would overlap.
    const { error } = await db.rpc('update_playing_field', {
      p_field_id: fieldId,
      p_changes: fieldChanges,
    });
    const code = errorCode(error);
    const hint = errorHint(error);
    if (code === '23505') return serviceError('conflict', DUPLICATE_NAME);
    if (code === '23P01' || hint === 'field_zone_change_overlap') {
      return serviceError('conflict', OVERLAP_MESSAGE);
    }
    if (hint === 'field_not_found') return serviceError('not_found', FIELD_NOT_FOUND);
    const concurrent = concurrentWriteRefusal<{ fieldId: string }>(error);
    if (concurrent) return concurrent;
    if (error) throw error;
    return serviceOk({ fieldId });
  } catch (error) {
    return failed('updatePlayingField', context, actorUserId, error);
  }
}

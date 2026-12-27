import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  PlayerProfile,
  PlayerHighlightVideo,
  PlayerProfilePhoto,
  VideoProvider,
  PlayerProfileVisibility,
  PlayerProfileFieldVisibility,
} from '@baseball/shared';
import { EventType } from '@baseball/shared';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyClient = SupabaseClient<any>;

const PROFILE_COLUMNS = `
  user_id, handle, is_public, visibility, field_visibility, headline, bio, profile_photo_url,
  height_inches, weight_lbs, gpa, sat_score, act_score, target_majors,
  sixty_yard_dash_seconds, exit_velocity_mph, pitch_velocity_mph, pop_time_seconds,
  achievements, created_at, updated_at
`;

const HIGHLIGHT_COLUMNS = 'id, user_id, title, url, provider, sort_order, created_at';
const PHOTO_COLUMNS = 'id, user_id, storage_path, caption, sort_order, created_at';

// --- mappers ----------------------------------------------------------------

type ProfileRow = {
  user_id: string;
  handle: string;
  is_public: boolean;
  visibility?: PlayerProfileVisibility;
  field_visibility?: PlayerProfileFieldVisibility;
  headline: string | null;
  bio: string | null;
  profile_photo_url: string | null;
  height_inches: number | null;
  weight_lbs: number | null;
  gpa: number | null;
  sat_score: number | null;
  act_score: number | null;
  target_majors: string[] | null;
  sixty_yard_dash_seconds: number | null;
  exit_velocity_mph: number | null;
  pitch_velocity_mph: number | null;
  pop_time_seconds: number | null;
  achievements: string[] | null;
  created_at: string;
  updated_at: string;
};

function mapProfile(row: ProfileRow): PlayerProfile {
  return {
    userId: row.user_id,
    handle: row.handle,
    isPublic: row.is_public,
    visibility: row.visibility ?? (row.is_public ? 'public' : 'private'),
    fieldVisibility: row.field_visibility ?? {
      academics: false,
      measurables: true,
      media: true,
    },
    headline: row.headline,
    bio: row.bio,
    profilePhotoUrl: row.profile_photo_url,
    heightInches: row.height_inches,
    weightLbs: row.weight_lbs,
    gpa: row.gpa !== null ? Number(row.gpa) : null,
    satScore: row.sat_score,
    actScore: row.act_score,
    targetMajors: row.target_majors ?? [],
    sixtyYardDashSeconds:
      row.sixty_yard_dash_seconds !== null ? Number(row.sixty_yard_dash_seconds) : null,
    exitVelocityMph: row.exit_velocity_mph,
    pitchVelocityMph: row.pitch_velocity_mph,
    popTimeSeconds: row.pop_time_seconds !== null ? Number(row.pop_time_seconds) : null,
    achievements: row.achievements ?? [],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

type HighlightRow = {
  id: string;
  user_id: string;
  title: string;
  url: string;
  provider: VideoProvider;
  sort_order: number;
  created_at: string;
};

function mapHighlight(row: HighlightRow): PlayerHighlightVideo {
  return {
    id: row.id,
    userId: row.user_id,
    title: row.title,
    url: row.url,
    provider: row.provider,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
  };
}

type PhotoRow = {
  id: string;
  user_id: string;
  storage_path: string;
  caption: string | null;
  sort_order: number;
  created_at: string;
};

function mapPhoto(row: PhotoRow): PlayerProfilePhoto {
  return {
    id: row.id,
    userId: row.user_id,
    storagePath: row.storage_path,
    caption: row.caption,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
  };
}

// --- profile queries --------------------------------------------------------

export async function getProfileByUserId(
  client: AnyClient,
  userId: string,
): Promise<PlayerProfile | null> {
  const { data, error } = await client
    .from('player_profiles')
    .select(PROFILE_COLUMNS)
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw error;
  return data ? mapProfile(data as ProfileRow) : null;
}

export async function getProfileByHandle(
  client: AnyClient,
  handle: string,
): Promise<{
  profile: PlayerProfile;
  highlights: PlayerHighlightVideo[];
  photos: PlayerProfilePhoto[];
} | null> {
  // Handles are stored lowercase (enforced by CHECK constraint). Use exact
  // equality on the lowercased value — ilike would treat underscores as
  // single-character wildcards and match too broadly.
  const { data: profileRow, error: profileErr } = await client
    .from('player_profiles')
    .select(PROFILE_COLUMNS)
    .eq('handle', handle.toLowerCase())
    .maybeSingle();
  if (profileErr) throw profileErr;
  if (!profileRow) return null;

  const profile = mapProfile(profileRow as ProfileRow);
  const [highlights, photos] = await Promise.all([
    listHighlights(client, profile.userId),
    listPhotos(client, profile.userId),
  ]);
  return { profile, highlights, photos };
}

export type PlayerProfileUpdate = Partial<{
  handle: string;
  isPublic: boolean;
  visibility: PlayerProfileVisibility;
  fieldVisibility: PlayerProfileFieldVisibility;
  headline: string | null;
  bio: string | null;
  profilePhotoUrl: string | null;
  heightInches: number | null;
  weightLbs: number | null;
  gpa: number | null;
  satScore: number | null;
  actScore: number | null;
  targetMajors: string[];
  sixtyYardDashSeconds: number | null;
  exitVelocityMph: number | null;
  pitchVelocityMph: number | null;
  popTimeSeconds: number | null;
  achievements: string[];
  /** The login making this write (the player or a parent), stored as `updated_by`. */
  updatedBy: string;
}>;

function toRow(update: PlayerProfileUpdate): Record<string, unknown> {
  const row: Record<string, unknown> = {};
  if (update.handle !== undefined) row.handle = update.handle;
  if (update.isPublic !== undefined) row.is_public = update.isPublic;
  if (update.visibility !== undefined) {
    row.visibility = update.visibility;
    row.is_public = update.visibility === 'public';
  }
  if (update.fieldVisibility !== undefined) row.field_visibility = update.fieldVisibility;
  if (update.headline !== undefined) row.headline = update.headline;
  if (update.bio !== undefined) row.bio = update.bio;
  if (update.profilePhotoUrl !== undefined) row.profile_photo_url = update.profilePhotoUrl;
  if (update.heightInches !== undefined) row.height_inches = update.heightInches;
  if (update.weightLbs !== undefined) row.weight_lbs = update.weightLbs;
  if (update.gpa !== undefined) row.gpa = update.gpa;
  if (update.satScore !== undefined) row.sat_score = update.satScore;
  if (update.actScore !== undefined) row.act_score = update.actScore;
  if (update.targetMajors !== undefined) row.target_majors = update.targetMajors;
  if (update.sixtyYardDashSeconds !== undefined)
    row.sixty_yard_dash_seconds = update.sixtyYardDashSeconds;
  if (update.exitVelocityMph !== undefined) row.exit_velocity_mph = update.exitVelocityMph;
  if (update.pitchVelocityMph !== undefined) row.pitch_velocity_mph = update.pitchVelocityMph;
  if (update.popTimeSeconds !== undefined) row.pop_time_seconds = update.popTimeSeconds;
  if (update.achievements !== undefined) row.achievements = update.achievements;
  if (update.updatedBy !== undefined) row.updated_by = update.updatedBy;
  return row;
}

/**
 * Updates an existing profile. With `expectedUpdatedAt` (the exact text read before) only a row
 * unchanged since is written. Null when no row matched: none exists, or it changed.
 */
export async function updateProfile(
  client: AnyClient,
  userId: string,
  update: PlayerProfileUpdate,
  expectedUpdatedAt?: string,
): Promise<PlayerProfile | null> {
  let query = client.from('player_profiles').update(toRow(update)).eq('user_id', userId);
  if (expectedUpdatedAt !== undefined) query = query.eq('updated_at', expectedUpdatedAt);
  const { data, error } = await query.select(PROFILE_COLUMNS).maybeSingle();
  if (error) throw error;
  return data ? mapProfile(data as ProfileRow) : null;
}

export async function upsertProfile(
  client: AnyClient,
  userId: string,
  update: PlayerProfileUpdate & { handle?: string },
): Promise<PlayerProfile> {
  // An existing row gets a scoped UPDATE, so a partial write (the publish toggle, the photo) needs
  // no handle: an INSERT … ON CONFLICT would fail the NOT NULL handle check before the conflict.
  // Only a new profile is inserted, and it must come with a handle.
  const { data: existing, error: existingError } = await client
    .from('player_profiles')
    .select('user_id')
    .eq('user_id', userId)
    .maybeSingle();
  if (existingError) throw existingError;

  if (existing) {
    const { data, error } = await client
      .from('player_profiles')
      .update(toRow(update))
      .eq('user_id', userId)
      .select(PROFILE_COLUMNS)
      .single();
    if (error) throw error;
    return mapProfile(data as ProfileRow);
  }

  if (!update.handle) throw new Error('Handle is required to create a profile');
  const { data, error } = await client
    .from('player_profiles')
    .insert({ ...toRow(update), user_id: userId, handle: update.handle })
    .select(PROFILE_COLUMNS)
    .single();
  if (error) throw error;
  return mapProfile(data as ProfileRow);
}

export async function isHandleAvailable(
  client: AnyClient,
  handle: string,
  excludeUserId?: string,
): Promise<boolean> {
  let query = client
    .from('player_profiles')
    .select('user_id')
    .eq('handle', handle.toLowerCase());
  if (excludeUserId) query = query.neq('user_id', excludeUserId);
  const { data, error } = await query.maybeSingle();
  if (error) throw error;
  return data === null;
}

// --- highlights -------------------------------------------------------------

export async function listHighlights(
  client: AnyClient,
  userId: string,
): Promise<PlayerHighlightVideo[]> {
  const { data, error } = await client
    .from('player_highlight_videos')
    .select(HIGHLIGHT_COLUMNS)
    .eq('user_id', userId)
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true });
  if (error) throw error;
  return (data ?? []).map((r) => mapHighlight(r as HighlightRow));
}

export async function addHighlight(
  client: AnyClient,
  userId: string,
  input: { title: string; url: string; provider: VideoProvider; sortOrder?: number },
): Promise<PlayerHighlightVideo> {
  const { data, error } = await client
    .from('player_highlight_videos')
    .insert({
      user_id: userId,
      title: input.title,
      url: input.url,
      provider: input.provider,
      sort_order: input.sortOrder ?? 0,
    })
    .select(HIGHLIGHT_COLUMNS)
    .single();
  if (error) throw error;
  return mapHighlight(data as HighlightRow);
}

export async function deleteHighlight(
  client: AnyClient,
  userId: string,
  id: string,
): Promise<void> {
  const { error } = await client
    .from('player_highlight_videos')
    .delete()
    .eq('id', id)
    .eq('user_id', userId);
  if (error) throw error;
}

// --- photos -----------------------------------------------------------------

export async function listPhotos(
  client: AnyClient,
  userId: string,
): Promise<PlayerProfilePhoto[]> {
  const { data, error } = await client
    .from('player_profile_photos')
    .select(PHOTO_COLUMNS)
    .eq('user_id', userId)
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true });
  if (error) throw error;
  return (data ?? []).map((r) => mapPhoto(r as PhotoRow));
}

export async function addPhoto(
  client: AnyClient,
  userId: string,
  input: { storagePath: string; caption?: string | null; sortOrder?: number },
): Promise<PlayerProfilePhoto> {
  const { data, error } = await client
    .from('player_profile_photos')
    .insert({
      user_id: userId,
      storage_path: input.storagePath,
      caption: input.caption ?? null,
      sort_order: input.sortOrder ?? 0,
    })
    .select(PHOTO_COLUMNS)
    .single();
  if (error) throw error;
  return mapPhoto(data as PhotoRow);
}

export async function deletePhoto(
  client: AnyClient,
  userId: string,
  id: string,
): Promise<void> {
  const { error } = await client
    .from('player_profile_photos')
    .delete()
    .eq('id', id)
    .eq('user_id', userId);
  if (error) throw error;
}

// --- career stats aggregation ----------------------------------------------

/** Every players.id row linked to this user (across any team they've joined). */
export async function getPlayerIdsForUser(
  client: AnyClient,
  userId: string,
): Promise<string[]> {
  const { data, error } = await client
    .from('players')
    .select('id')
    .eq('user_id', userId);
  if (error) throw error;
  return (data ?? []).map((r: { id: string }) => r.id);
}

/** Status of a game whose book can hold stats: scored or being scored. */
const CAREER_GAME_STATUSES = ['completed', 'in_progress'];

/**
 * Every event type the stat derivers read, plus the 'game_reset' correction
 * marker (mirrors the web stats pages' RELEVANT_EVENT_TYPES). Built from the
 * enum so a new event type never silently drops out of career totals.
 */
const CAREER_EVENT_TYPES: string[] = [...Object.values(EventType), 'game_reset'];

/**
 * Events through which a player can enter a game without a `game_lineups` row
 * of their own: the starting pitcher named at the start, a substitute off the
 * bench, a reliever, a player line of an imported GameChanger game.
 */
const ENTRY_EVENT_TYPES: string[] = [
  EventType.GAME_START,
  EventType.SUBSTITUTION,
  EventType.PITCHING_CHANGE,
  EventType.IMPORTED_PLAYER_LINE,
];

/**
 * The game_events columns the stat derivers read. Player identity lives in
 * `payload` (`batterId`, `pitcherId`, `runnerId`, …); there are no player
 * columns on the table.
 */
const GAME_EVENT_COLUMNS =
  'id, game_id, sequence_number, event_type, inning, is_top_of_inning, payload, occurred_at';

const CAREER_GAME_COLUMNS =
  'id, season_id, team_id, scheduled_at, location_type, neutral_home_team, teams(id, name), seasons(id, name)';

/** ≤ PostgREST's `db-max-rows` (1000 on Supabase Cloud), so a page is never cut short. */
const PAGE_SIZE = 1000;
/** Ids per `in.(…)` filter, keeping request URLs well under proxy limits. */
const ID_CHUNK_SIZE = 100;
/** Pages per chunk before we refuse to return a partial read. */
const MAX_PAGES = 50;

type QueryError = { message: string } | null;
type RangedQuery = {
  range(from: number, to: number): PromiseLike<{ data: unknown[] | null; error: QueryError }>;
};

function chunk<T>(list: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < list.length; i += size) chunks.push(list.slice(i, i + size));
  return chunks;
}

/**
 * Read every row of a query whose `in.(…)` filter takes `ids`, chunking the ids
 * and paging each chunk. The query must be ordered so pages are stable. Throws
 * on any error, and rather than return a silently truncated read.
 */
async function readAllForIds<T>(
  ids: string[],
  buildQuery: (idChunk: string[]) => RangedQuery,
  label: string,
): Promise<T[]> {
  const rows: T[] = [];
  for (const idChunk of chunk(ids, ID_CHUNK_SIZE)) {
    // Step by the rows returned and stop on an empty page, so a server row cap
    // below PAGE_SIZE neither skips nor drops rows.
    let from = 0;
    for (let page = 0; ; page++) {
      if (page === MAX_PAGES) {
        throw new Error(
          `[career-stats] ${label} read hit ${MAX_PAGES} pages for ${idChunk.length} id(s); refusing to return partial data`,
        );
      }
      const { data, error } = await buildQuery(idChunk).range(from, from + PAGE_SIZE - 1);
      if (error) {
        throw new Error(`[career-stats] ${label} read failed at offset ${from}: ${error.message}`);
      }
      const pageRows = (data ?? []) as T[];
      if (pageRows.length === 0) break;
      Array.prototype.push.apply(rows, pageRows);
      from += pageRows.length;
    }
  }
  return rows;
}

function payloadNamesPlayer(payload: unknown, playerIds: ReadonlySet<string>): boolean {
  if (!payload || typeof payload !== 'object') return false;
  return Object.values(payload as Record<string, unknown>).some(
    (value) => typeof value === 'string' && playerIds.has(value),
  );
}

/** The teams these player rows are, or were, rostered on. */
async function loadTeamIdsForPlayers(client: AnyClient, playerIds: string[]): Promise<string[]> {
  const [players, memberships] = await Promise.all([
    readAllForIds<{ team_id: string | null }>(
      playerIds,
      (ids) => client.from('players').select('team_id').in('id', ids).order('id'),
      'players',
    ),
    readAllForIds<{ team_id: string }>(
      playerIds,
      (ids) =>
        client.from('player_team_memberships').select('team_id').in('player_id', ids).order('id'),
      'player_team_memberships',
    ),
  ]);
  const teamIds = new Set<string>();
  for (const row of [...players, ...memberships]) if (row.team_id) teamIds.add(row.team_id);
  return [...teamIds];
}

/**
 * Ids of the games these players appeared in: every game with one of them in
 * its lineup, plus their teams' games in which a game start, substitution or
 * pitching change names one of them (a pinch hitter or reliever off the bench
 * has no lineup row). Only game ids are returned; callers filter by status.
 */
async function findCareerGameIds(client: AnyClient, playerIds: string[]): Promise<string[]> {
  const playerIdSet = new Set(playerIds);

  const [lineupRows, teamIds] = await Promise.all([
    readAllForIds<{ game_id: string }>(
      playerIds,
      (ids) => client.from('game_lineups').select('game_id').in('player_id', ids).order('id'),
      'game_lineups',
    ),
    loadTeamIdsForPlayers(client, playerIds),
  ]);
  const gameIds = new Set(lineupRows.map((row) => row.game_id));

  const teamGames = await readAllForIds<{ id: string }>(
    teamIds,
    (ids) =>
      client
        .from('games')
        .select('id')
        .in('team_id', ids)
        .in('status', CAREER_GAME_STATUSES)
        .order('id'),
    'team games',
  );
  const benchCandidates = teamGames.map((g) => g.id).filter((id) => !gameIds.has(id));

  const entryEvents = await readAllForIds<{ game_id: string; payload: unknown }>(
    benchCandidates,
    (ids) =>
      client
        .from('game_events')
        .select('game_id, payload')
        .in('game_id', ids)
        .in('event_type', ENTRY_EVENT_TYPES)
        .order('game_id')
        .order('sequence_number'),
    'entry events',
  );
  for (const event of entryEvents) {
    if (payloadNamesPlayer(event.payload, playerIdSet)) gameIds.add(event.game_id);
  }

  return [...gameIds];
}

type GameJoinRow = {
  id: string;
  season_id: string | null;
  team_id: string | null;
  scheduled_at: string | null;
  location_type: string | null;
  neutral_home_team: string | null;
  teams: { id: string; name: string } | { id: string; name: string }[] | null;
  seasons: { id: string; name: string } | { id: string; name: string }[] | null;
};

type CareerGameMeta = Omit<CareerEventRow, 'event' | 'gameId'>;

function toGameMeta(row: GameJoinRow): CareerGameMeta {
  const team = Array.isArray(row.teams) ? row.teams[0] : row.teams;
  const season = Array.isArray(row.seasons) ? row.seasons[0] : row.seasons;
  return {
    seasonId: row.season_id,
    seasonName: season?.name ?? null,
    teamId: row.team_id,
    teamName: team?.name ?? null,
    gameDate: row.scheduled_at,
    locationType: row.location_type,
    neutralHomeTeam: row.neutral_home_team,
  };
}

/**
 * Every event of every scored game a user's player rows appeared in, across
 * all their teams, each tagged with its game's team, season and home/away
 * facts.
 *
 * Whole games are returned, not only the events naming the player: pitching
 * and batting replay need each game's full context (inning changes, runners
 * on base, the active batting order). Rows are ordered by
 * (game_id, sequence_number). Uses a service-role client in practice, since
 * the games span teams the caller's RLS may not reach.
 */
export async function getCareerEventsForUser(
  client: AnyClient,
  userId: string,
): Promise<CareerEventRow[]> {
  const playerIds = await getPlayerIdsForUser(client, userId);
  if (playerIds.length === 0) return [];

  const candidateGameIds = await findCareerGameIds(client, playerIds);
  if (candidateGameIds.length === 0) return [];

  const games = await readAllForIds<GameJoinRow>(
    candidateGameIds,
    (ids) =>
      client
        .from('games')
        .select(CAREER_GAME_COLUMNS)
        .in('id', ids)
        .in('status', CAREER_GAME_STATUSES)
        .order('id'),
    'games',
  );
  const gameIndex = new Map(games.map((g) => [g.id, toGameMeta(g)]));
  if (gameIndex.size === 0) return [];

  const events = await readAllForIds<Record<string, unknown> & { game_id: string }>(
    [...gameIndex.keys()].sort(),
    (ids) =>
      client
        .from('game_events')
        .select(GAME_EVENT_COLUMNS)
        .in('game_id', ids)
        .in('event_type', CAREER_EVENT_TYPES)
        .order('game_id')
        .order('sequence_number'),
    'game_events',
  );

  const result: CareerEventRow[] = [];
  for (const event of events) {
    const meta = gameIndex.get(event.game_id);
    if (!meta) continue;
    result.push({ event, gameId: event.game_id, ...meta });
  }
  return result;
}

export type CareerEventRow = {
  /**
   * The raw `game_events` row (`GAME_EVENT_COLUMNS`, snake_case), as the
   * shared stat derivers and `filterResetAndReverted` read it.
   */
  event: Record<string, unknown>;
  gameId: string;
  seasonId: string | null;
  seasonName: string | null;
  teamId: string | null;
  teamName: string | null;
  /** The game's scheduled start (`games.scheduled_at`, ISO timestamp). */
  gameDate: string | null;
  /** `games.location_type`, for the home/away inference of lineup context. */
  locationType: string | null;
  neutralHomeTeam: string | null;
};

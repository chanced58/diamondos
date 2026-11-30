import type { SupabaseClient } from '@supabase/supabase-js';
import {
  scheduleSettingsSchema,
  type BookedGame,
  type PlannedGame,
  type ScheduleSettings,
} from '@baseball/shared';

/**
 * Reads behind the league schedule draft services (`schedule-drafts.ts`):
 * the league's teams, divisions, open draft and its games, and the games
 * already booked. Every function throws on a database error, so the calling
 * service fails the whole action and reports it.
 */

const MS_PER_DAY = 24 * 60 * 60 * 1000;
/** Rows asked for per request; the server may cap lower, so paging goes by rows received. */
const PAGE_SIZE = 1000;

type PageResult = { data: unknown; error: unknown };

/**
 * Every row of a query, read up to `PAGE_SIZE` at a time. Each page starts after the rows
 * already received and the read stops at an empty page, so a server row cap below
 * `PAGE_SIZE` hides nothing. The query must have a stable order.
 */
async function readAllPages<T>(
  page: (from: number, to: number) => PromiseLike<PageResult>,
): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; ) {
    const { data, error } = await page(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    const batch = (data ?? []) as T[];
    if (batch.length === 0) return rows;
    rows.push(...batch);
    from += batch.length;
  }
}

export interface ScheduleTeamRow {
  id: string;
  name: string;
  divisionId: string | null;
}

export interface ScheduleDivision {
  id: string;
  name: string;
}

export interface OpenDraft {
  id: string;
  season: string;
  settings: ScheduleSettings;
  /** `updated_at`, advanced by every change to the draft or its games (see `touchDraft`). */
  revision: string;
}

/** A draft game; `fieldId` is '' when its field was deleted. */
export type DraftGameRecord = PlannedGame & { id: string };

/** `leagues.schedules_games`, or null when the league does not exist. */
export async function loadSchedulesGames(
  db: SupabaseClient,
  leagueId: string,
): Promise<boolean | null> {
  const { data, error } = await db
    .from('leagues')
    .select('schedules_games')
    .eq('id', leagueId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return (data as { schedules_games: boolean | null }).schedules_games === true;
}

/** The league's active members with a real team, by name. */
export async function loadLeagueTeams(
  db: SupabaseClient,
  leagueId: string,
): Promise<ScheduleTeamRow[]> {
  const { data, error } = await db
    .from('league_members')
    .select('team_id, division_id, teams(name)')
    .eq('league_id', leagueId)
    .eq('is_active', true);
  if (error) throw error;
  type MemberRow = {
    team_id: string | null;
    division_id: string | null;
    teams: { name: string } | { name: string }[] | null;
  };
  return ((data ?? []) as MemberRow[])
    .filter((row): row is MemberRow & { team_id: string } => row.team_id !== null)
    .map((row) => {
      const team = Array.isArray(row.teams) ? row.teams[0] : row.teams;
      return { id: row.team_id, name: team?.name ?? 'Team', divisionId: row.division_id };
    })
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

export async function loadLeagueDivisions(
  db: SupabaseClient,
  leagueId: string,
): Promise<ScheduleDivision[]> {
  const { data, error } = await db
    .from('league_divisions')
    .select('id, name')
    .eq('league_id', leagueId)
    .order('name', { ascending: true });
  if (error) throw error;
  return (data ?? []) as ScheduleDivision[];
}

/** Stored settings, validated again: they are jsonb, so nothing else holds their shape. */
export function parseStoredSettings(raw: unknown): ScheduleSettings {
  const parsed = scheduleSettingsSchema.safeParse(raw);
  if (!parsed.success) throw new Error('Stored schedule settings are not valid.');
  return parsed.data;
}

/** The open draft's id, without reading its settings (discard and remove work on any draft). */
export async function loadOpenDraftId(
  db: SupabaseClient,
  leagueId: string,
): Promise<string | null> {
  const { data, error } = await db
    .from('league_schedule_drafts')
    .select('id')
    .eq('league_id', leagueId)
    .eq('status', 'draft')
    .maybeSingle();
  if (error) throw error;
  return data ? (data as { id: string }).id : null;
}

export async function loadOpenDraft(
  db: SupabaseClient,
  leagueId: string,
): Promise<OpenDraft | null> {
  const { data, error } = await db
    .from('league_schedule_drafts')
    .select('id, season, settings, updated_at')
    .eq('league_id', leagueId)
    .eq('status', 'draft')
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const row = data as { id: string; season: string; settings: unknown; updated_at: string };
  return {
    id: row.id,
    season: row.season,
    settings: parseStoredSettings(row.settings),
    revision: row.updated_at,
  };
}

/** The draft's current revision, or null once it is no longer open. */
export async function loadOpenDraftRevision(
  db: SupabaseClient,
  draftId: string,
): Promise<string | null> {
  const { data, error } = await db
    .from('league_schedule_drafts')
    .select('updated_at')
    .eq('id', draftId)
    .eq('status', 'draft')
    .maybeSingle();
  if (error) throw error;
  return data ? (data as { updated_at: string }).updated_at : null;
}

/**
 * Advances an open draft's revision (its `updated_at`; the table's trigger sets
 * it on any update). Every draft-game write calls it before and after the
 * write, so a publish or discard of the revision an admin reviewed refuses a
 * draft that changed since. False when the draft is no longer open.
 */
export async function touchDraft(db: SupabaseClient, draftId: string): Promise<boolean> {
  const { data, error } = await db
    .from('league_schedule_drafts')
    .update({ updated_at: new Date().toISOString() })
    .eq('id', draftId)
    .eq('status', 'draft')
    .select('id');
  if (error) throw error;
  return Array.isArray(data) && data.length > 0;
}

/** The settings of the league's latest published or discarded draft, for a new run. */
export async function loadLastSettings(
  db: SupabaseClient,
  leagueId: string,
): Promise<ScheduleSettings | null> {
  const { data, error } = await db
    .from('league_schedule_drafts')
    .select('settings')
    .eq('league_id', leagueId)
    .in('status', ['published', 'discarded'])
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const parsed = scheduleSettingsSchema.safeParse((data as { settings: unknown }).settings);
  return parsed.success ? parsed.data : null;
}

export async function loadDraftGames(
  db: SupabaseClient,
  draftId: string,
): Promise<DraftGameRecord[]> {
  type Row = {
    id: string;
    home_team_id: string;
    away_team_id: string;
    field_id: string | null;
    starts_at: string;
    duration_minutes: number;
  };
  const rows = await readAllPages<Row>((from, to) =>
    db
      .from('league_schedule_draft_games')
      .select('id, home_team_id, away_team_id, field_id, starts_at, duration_minutes')
      .eq('draft_id', draftId)
      .order('starts_at', { ascending: true })
      .order('id', { ascending: true })
      .range(from, to),
  );
  return rows.map((row) => ({
    id: row.id,
    homeTeamId: row.home_team_id,
    awayTeamId: row.away_team_id,
    fieldId: row.field_id ?? '',
    startsAt: new Date(row.starts_at).toISOString(),
    durationMinutes: row.duration_minutes,
  }));
}

export type BookingRange = { from: string; to: string };

/**
 * The UTC window to read booked field games in: the day before the first
 * date to two days after the last (local dates in any zone fall inside it).
 * `extraInstants` widen it to cover draft games placed outside the season.
 */
export function bookingRange(settings: ScheduleSettings, extraInstants: string[]): BookingRange {
  const dates = [
    settings.startDate,
    settings.endDate,
    ...extraInstants.map((at) => at.slice(0, 10)),
  ];
  const first = dates.reduce((min, date) => (date < min ? date : min));
  const last = dates.reduce((max, date) => (date > max ? date : max));
  return {
    from: new Date(Date.parse(`${first}T00:00:00Z`) - MS_PER_DAY).toISOString(),
    to: new Date(Date.parse(`${last}T00:00:00Z`) + 2 * MS_PER_DAY).toISOString(),
  };
}

interface LeagueGameTimeRow {
  id: string;
  league_id: string;
  season: string;
  home_team_id: string;
  away_team_id: string;
  field_id: string | null;
  scheduled_at: string;
  ends_at: string;
  time_zone: string | null;
}

const BOOKED_COLUMNS =
  'id, league_id, season, home_team_id, away_team_id, field_id, scheduled_at, ends_at, time_zone';

function toBooked(row: LeagueGameTimeRow, countsTowardMatchups: boolean): BookedGame {
  return {
    fieldId: row.field_id,
    homeTeamId: row.home_team_id,
    awayTeamId: row.away_team_id,
    startsAt: new Date(row.scheduled_at).toISOString(),
    endsAt: new Date(row.ends_at).toISOString(),
    countsTowardMatchups,
    timeZone: row.time_zone,
  };
}

/**
 * Games already booked, each listed once:
 * - the league's non-cancelled games of the season, whenever they are (they
 *   count toward matchups);
 * - any league's non-cancelled games on these fields in the range (they hold
 *   the field);
 * - any league's non-cancelled games of these teams in the range, in any
 *   season and on any field (they hold the team, as `create_league_games`
 *   checks at publish).
 * Only the league's own games of the season count toward matchups.
 */
export async function loadBooked(
  db: SupabaseClient,
  leagueId: string,
  season: string,
  fieldIds: string[],
  teamIds: string[],
  range: BookingRange,
): Promise<BookedGame[]> {
  const seasonRows = await readAllPages<LeagueGameTimeRow>((from, to) =>
    db
      .from('league_games')
      .select(BOOKED_COLUMNS)
      .eq('league_id', leagueId)
      .eq('season', season)
      .neq('status', 'cancelled')
      .order('id', { ascending: true })
      .range(from, to),
  );
  const fieldRows =
    fieldIds.length === 0
      ? []
      : await readAllPages<LeagueGameTimeRow>((from, to) =>
          db
            .from('league_games')
            .select(BOOKED_COLUMNS)
            .in('field_id', fieldIds)
            .neq('status', 'cancelled')
            .lt('scheduled_at', range.to)
            .gt('ends_at', range.from)
            .order('id', { ascending: true })
            .range(from, to),
        );
  const teamList = [...new Set(teamIds)].join(',');
  const teamRows =
    teamList === ''
      ? []
      : await readAllPages<LeagueGameTimeRow>((from, to) =>
          db
            .from('league_games')
            .select(BOOKED_COLUMNS)
            .or(`home_team_id.in.(${teamList}),away_team_id.in.(${teamList})`)
            .neq('status', 'cancelled')
            .lt('scheduled_at', range.to)
            .gt('ends_at', range.from)
            .order('id', { ascending: true })
            .range(from, to),
        );

  const byId = new Map<string, LeagueGameTimeRow>();
  for (const row of [...seasonRows, ...fieldRows, ...teamRows]) {
    if (!byId.has(row.id)) byId.set(row.id, row);
  }
  return [...byId.values()].map((row) =>
    toBooked(row, row.league_id === leagueId && row.season === season),
  );
}

/** A stable 32-bit seed (FNV-1a) so a re-run with the same settings gives the same schedule. */
export function scheduleSeed(leagueId: string, season: string): number {
  let hash = 0x811c9dc5;
  for (const char of `${leagueId}:${season}`) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

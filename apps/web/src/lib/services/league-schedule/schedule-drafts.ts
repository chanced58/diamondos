import type { SupabaseClient } from '@supabase/supabase-js';
import {
  checkPlannedGame,
  draftGameIdInputSchema,
  draftGameInputSchema,
  generateLeagueSchedule,
  generateScheduleInputSchema,
  leagueIdInputSchema,
  requiredMeetings,
  scheduleWarnings,
  summarizeSchedule,
  zonedDateTimeToUtc,
  type BookedGame,
  type DraftCheck,
  type GenerateResult,
  type PlannedGame,
  type ScheduleField,
  type ScheduleSettings,
  type ScheduleTeam,
  type TeamScheduleSummary,
} from '@baseball/shared';
import { reportError } from '@/lib/errors/report-error';
import { authorizeLeagueStaff } from '../league-admin/authorize';
import { buildLeagueGameRows, type LeagueGameToCreate } from '../league-games/league-games';
import {
  listPlayingFields,
  loadUsableField,
  type PlayingField,
} from '../playing-fields/playing-fields';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '../result';
import {
  bookingRange,
  loadBooked,
  loadDraftGames,
  loadLastSettings,
  loadLeagueDivisions,
  loadLeagueTeams,
  loadOpenDraft,
  loadOpenDraftId,
  loadSchedulesGames,
  scheduleSeed,
  type DraftGameRecord,
  type OpenDraft,
  type ScheduleDivision,
  type ScheduleTeamRow,
} from './schedule-data';

/**
 * A league's schedule draft: generated from the schedule settings, edited by
 * hand, then published as league games in one database call. Draft games book
 * nothing, so every load and the publish check them against live games. League
 * admins generate, edit, discard and publish; any league staff read. Reads live
 * in `schedule-data.ts`. Called by the web schedule builder's actions and page
 * (there are no mobile routes for it yet).
 */

const AREA = 'league.schedule';
const ADMIN_ONLY = 'Only league admins can change the league schedule.';
const SOMETHING_WRONG = 'Something went wrong. Please try again.';
const NO_DRAFT = 'There is no open schedule draft.';
const NOTHING_CREATED =
  'The schedule changed while you were publishing. Nothing was created; review the draft and try again.';
const MS_PER_MINUTE = 60 * 1000;
/** Old draft games deleted per request, to keep the id list in the URL short. */
const DELETE_BATCH = 200;

export type DraftGameView = PlannedGame & { id: string; check: DraftCheck };
export type ScheduleDraftView = {
  draftId: string | null;
  settings: ScheduleSettings | null;
  lastSettings: ScheduleSettings | null;
  games: DraftGameView[];
  unplaced: GenerateResult['unplaced'];
  summary: TeamScheduleSummary[];
  /** The generator's warnings for the stored settings, then games on a gone field or team. */
  warnings: string[];
  teams: ScheduleTeamRow[];
  divisions: ScheduleDivision[];
  fields: PlayingField[];
};

function failed<T>(
  action: string,
  leagueId: string,
  actorUserId: string,
  error: unknown,
): ServiceResult<T> {
  reportError(AREA, error, { userId: actorUserId, details: { action, leagueId } });
  return serviceError('failed', SOMETHING_WRONG);
}

function authorizeAdmin(db: SupabaseClient, actorUserId: string, leagueId: string) {
  return authorizeLeagueStaff(db, actorUserId, leagueId, {
    requireAdmin: true,
    forbiddenMessage: ADMIN_ONLY,
  });
}

function toScheduleTeams(teams: ScheduleTeamRow[]): ScheduleTeam[] {
  return teams.map((team) => ({ id: team.id, divisionId: team.divisionId }));
}

function toScheduleFields(fields: PlayingField[]): ScheduleField[] {
  return fields.map((field) => ({ id: field.id, timeZone: field.timeZone }));
}

/** Every field the league can see, inactive ones included, for the zones of older draft games. */
async function loadAllFields(
  db: SupabaseClient,
  actorUserId: string,
  leagueId: string,
): Promise<ServiceResult<PlayingField[]>> {
  const listed = await listPlayingFields(db, actorUserId, { leagueId, includeInactive: true });
  return listed.ok ? serviceOk(listed.data.fields) : listed;
}

function fieldIdsFor(settings: ScheduleSettings, games: PlannedGame[]): string[] {
  const ids = [
    ...settings.fields.map((field) => field.fieldId),
    ...games.map((game) => game.fieldId),
  ];
  return [...new Set(ids.filter((id) => id !== ''))];
}

/** The league's teams and every team in these games: whose other games hold their time. */
function teamIdsFor(teams: ScheduleTeamRow[], games: PlannedGame[]): string[] {
  const ids = [
    ...teams.map((team) => team.id),
    ...games.flatMap((game) => [game.homeTeamId, game.awayTeamId]),
  ];
  return [...new Set(ids)];
}

function loadBookedFor(
  db: SupabaseClient,
  leagueId: string,
  draft: OpenDraft,
  games: PlannedGame[],
  teams: ScheduleTeamRow[],
): Promise<BookedGame[]> {
  const range = bookingRange(
    draft.settings,
    games.map((game) => game.startsAt),
  );
  return loadBooked(
    db,
    leagueId,
    draft.season,
    fieldIdsFor(draft.settings, games),
    teamIdsFor(teams, games),
    range,
  );
}

function checkGames(
  games: DraftGameRecord[],
  booked: BookedGame[],
  settings: ScheduleSettings,
  fields: ScheduleField[],
): DraftGameView[] {
  return games.map((game, index) => ({
    ...game,
    check: checkPlannedGame(
      game,
      games.filter((_, otherIndex) => otherIndex !== index),
      booked,
      settings,
      fields,
    ),
  }));
}

function pairKey(teamIdA: string, teamIdB: string): string {
  return teamIdA < teamIdB ? `${teamIdA}|${teamIdB}` : `${teamIdB}|${teamIdA}`;
}

/** Required meetings not yet in the draft or already booked, one entry per missing meeting. */
function missingMeetings(
  teams: ScheduleTeam[],
  settings: ScheduleSettings,
  games: PlannedGame[],
  booked: BookedGame[],
): GenerateResult['unplaced'] {
  const played = new Map<string, number>();
  const counted = [...games, ...booked.filter((game) => game.countsTowardMatchups)];
  for (const game of counted) {
    const key = pairKey(game.homeTeamId, game.awayTeamId);
    played.set(key, (played.get(key) ?? 0) + 1);
  }
  const unplaced: GenerateResult['unplaced'] = [];
  teams.forEach((teamA, index) => {
    for (const teamB of teams.slice(index + 1)) {
      const missing =
        requiredMeetings(teamA, teamB, settings.matchups) -
        (played.get(pairKey(teamA.id, teamB.id)) ?? 0);
      const sameDivision = teamA.divisionId !== null && teamA.divisionId === teamB.divisionId;
      for (let meeting = 0; meeting < missing; meeting += 1) {
        unplaced.push({ teamA: teamA.id, teamB: teamB.id, sameDivision });
      }
    }
  });
  return unplaced;
}

/**
 * The generator's warnings for the stored settings (recomputed, as the draft
 * does not store them), then problems with the draft games themselves.
 */
function loadWarnings(
  draft: OpenDraft,
  games: PlannedGame[],
  teams: ScheduleTeamRow[],
  fields: PlayingField[],
  booked: BookedGame[],
): string[] {
  const activeFields = new Set(fields.filter((field) => field.isActive).map((field) => field.id));
  const teamIds = new Set(teams.map((team) => team.id));
  const settingsFields = fields.filter(
    (field) =>
      field.isActive && draft.settings.fields.some((chosen) => chosen.fieldId === field.id),
  );
  const warnings = scheduleWarnings({
    teams: toScheduleTeams(teams),
    fields: toScheduleFields(settingsFields),
    settings: draft.settings,
    booked,
  });
  const offField = games.filter((game) => !activeFields.has(game.fieldId)).length;
  if (offField > 0) {
    warnings.push(`${offField} draft game(s) are on a field that is no longer available.`);
  }
  const goneTeam = games.filter(
    (game) => !teamIds.has(game.homeTeamId) || !teamIds.has(game.awayTeamId),
  ).length;
  if (goneTeam > 0) {
    warnings.push(`${goneTeam} draft game(s) have a team that is no longer in the league.`);
  }
  return warnings;
}

// ── Load ─────────────────────────────────────────────────────────────────────

export async function loadScheduleDraft(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<ScheduleDraftView>> {
  const parsed = leagueIdInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { leagueId } = parsed.data;

  const access = await authorizeLeagueStaff(db, actorUserId, leagueId, { requireAdmin: false });
  if (!access.ok) return access;

  try {
    const allFields = await loadAllFields(db, actorUserId, leagueId);
    if (!allFields.ok) return allFields;
    const [teams, divisions, draft] = await Promise.all([
      loadLeagueTeams(db, leagueId),
      loadLeagueDivisions(db, leagueId),
      loadOpenDraft(db, leagueId),
    ]);

    if (!draft) {
      return serviceOk({
        draftId: null,
        settings: null,
        lastSettings: await loadLastSettings(db, leagueId),
        games: [],
        unplaced: [],
        summary: [],
        warnings: [],
        teams,
        divisions,
        fields: allFields.data.filter((field) => field.isActive),
      });
    }

    const games = await loadDraftGames(db, draft.id);
    const booked = await loadBookedFor(db, leagueId, draft, games, teams);
    const scheduleFields = toScheduleFields(allFields.data);
    const scheduleTeams = toScheduleTeams(teams);
    const usedFields = new Set(games.map((game) => game.fieldId));
    return serviceOk({
      draftId: draft.id,
      settings: draft.settings,
      lastSettings: null,
      games: checkGames(games, booked, draft.settings, scheduleFields),
      unplaced: missingMeetings(scheduleTeams, draft.settings, games, booked),
      summary: summarizeSchedule(scheduleTeams, draft.settings, games, booked, scheduleFields),
      warnings: loadWarnings(draft, games, teams, allFields.data, booked),
      teams,
      divisions,
      fields: allFields.data.filter((field) => field.isActive || usedFields.has(field.id)),
    });
  } catch (error) {
    return failed('loadScheduleDraft', leagueId, actorUserId, error);
  }
}

// ── Generate ─────────────────────────────────────────────────────────────────

async function insertDraft(
  db: SupabaseClient,
  leagueId: string,
  actorUserId: string,
  settings: ScheduleSettings,
): Promise<ServiceResult<string>> {
  const { data, error } = await db
    .from('league_schedule_drafts')
    .insert({
      league_id: leagueId,
      season: settings.season,
      settings,
      status: 'draft',
      created_by: actorUserId,
    })
    .select('id')
    .single();
  if ((error as { code?: string } | null)?.code === '23505') {
    return serviceError('conflict', 'A schedule draft was just started. Reload and try again.');
  }
  if (error || !data) throw error ?? new Error('Draft insert returned no row.');
  return serviceOk((data as { id: string }).id);
}

/**
 * Puts the run's games and settings on the league's open draft (created when
 * there is none). The new games go in first, so a failed insert leaves the
 * previous games and settings as they were; then the old games go and the
 * settings follow.
 */
async function replaceDraft(
  db: SupabaseClient,
  leagueId: string,
  actorUserId: string,
  settings: ScheduleSettings,
  games: PlannedGame[],
): Promise<ServiceResult<string>> {
  const openId = await loadOpenDraftId(db, leagueId);
  const oldGameIds = openId ? (await loadDraftGames(db, openId)).map((game) => game.id) : [];
  let draftId = openId;
  if (!draftId) {
    const inserted = await insertDraft(db, leagueId, actorUserId, settings);
    if (!inserted.ok) return inserted;
    draftId = inserted.data;
  }

  if (games.length > 0) {
    const { error } = await db.from('league_schedule_draft_games').insert(
      games.map((game) => ({
        draft_id: draftId,
        home_team_id: game.homeTeamId,
        away_team_id: game.awayTeamId,
        field_id: game.fieldId,
        starts_at: game.startsAt,
        duration_minutes: game.durationMinutes,
      })),
    );
    if (error) throw error;
  }
  for (let index = 0; index < oldGameIds.length; index += DELETE_BATCH) {
    const { error } = await db
      .from('league_schedule_draft_games')
      .delete()
      .eq('draft_id', draftId)
      .in('id', oldGameIds.slice(index, index + DELETE_BATCH));
    if (error) throw error;
  }
  if (openId) {
    const { error } = await db
      .from('league_schedule_drafts')
      .update({ season: settings.season, settings })
      .eq('id', openId);
    if (error) throw error;
  }
  return serviceOk(draftId);
}

export async function generateScheduleDraft(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ draftId: string }>> {
  const parsed = generateScheduleInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { leagueId, settings } = parsed.data;

  const access = await authorizeAdmin(db, actorUserId, leagueId);
  if (!access.ok) return access;

  try {
    const schedulesGames = await loadSchedulesGames(db, leagueId);
    if (schedulesGames === null) return serviceError('not_found', 'League not found.');
    if (!schedulesGames) return serviceError('invalid', 'Turn on league scheduling first.');

    const [teams, divisions] = await Promise.all([
      loadLeagueTeams(db, leagueId),
      loadLeagueDivisions(db, leagueId),
    ]);
    if (settings.matchups.mode === 'division_weighted' && divisions.length < 2) {
      return serviceError('invalid', 'Division weighting needs at least two divisions.');
    }

    const fields: PlayingField[] = [];
    for (const { fieldId } of settings.fields) {
      const field = await loadUsableField(db, leagueId, fieldId);
      if (!field) return serviceError('invalid', 'One of the chosen fields is not available.');
      fields.push(field);
    }

    const booked = await loadBooked(
      db,
      leagueId,
      settings.season,
      fields.map((field) => field.id),
      teams.map((team) => team.id),
      bookingRange(settings, []),
    );
    const result = generateLeagueSchedule({
      teams: toScheduleTeams(teams),
      fields: toScheduleFields(fields),
      settings,
      booked,
      seed: scheduleSeed(leagueId, settings.season),
    });

    const saved = await replaceDraft(db, leagueId, actorUserId, settings, result.games);
    if (!saved.ok) return saved;
    const draftId = saved.data;
    return serviceOk({ draftId });
  } catch (error) {
    return failed('generateScheduleDraft', leagueId, actorUserId, error);
  }
}

// ── Edit ─────────────────────────────────────────────────────────────────────

function overlaps(game: PlannedGame, startsAt: string, endMs: number): boolean {
  const startMs = Date.parse(game.startsAt);
  return Date.parse(startsAt) < startMs + game.durationMinutes * MS_PER_MINUTE && startMs < endMs;
}

/** The team of `game` that already plays at its time (home first). */
function busyTeamId(game: PlannedGame, others: PlannedGame[], booked: BookedGame[]): string {
  const busy = (teamId: string) =>
    others.some(
      (other) =>
        (other.homeTeamId === teamId || other.awayTeamId === teamId) &&
        overlaps(
          game,
          other.startsAt,
          Date.parse(other.startsAt) + other.durationMinutes * MS_PER_MINUTE,
        ),
    ) ||
    booked.some(
      (other) =>
        (other.homeTeamId === teamId || other.awayTeamId === teamId) &&
        overlaps(game, other.startsAt, Date.parse(other.endsAt)),
    );
  return busy(game.homeTeamId) ? game.homeTeamId : game.awayTeamId;
}

export async function saveDraftGame(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ draftGameId: string }>> {
  const parsed = draftGameInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const input = parsed.data;
  const { leagueId } = input;

  const access = await authorizeAdmin(db, actorUserId, leagueId);
  if (!access.ok) return access;

  try {
    const draft = await loadOpenDraft(db, leagueId);
    if (!draft) return serviceError('not_found', NO_DRAFT);
    const field = await loadUsableField(db, leagueId, input.fieldId);
    if (!field) return serviceError('not_found', 'Field not found.');
    const teams = await loadLeagueTeams(db, leagueId);
    const teamName = new Map(teams.map((team) => [team.id, team.name]));
    if (!teamName.has(input.homeTeamId) || !teamName.has(input.awayTeamId)) {
      return serviceError('invalid', 'Both teams must be active teams in the league.');
    }

    let startsAt: string;
    try {
      startsAt = zonedDateTimeToUtc(input.date, input.time, field.timeZone);
    } catch {
      return serviceError('invalid', 'That date and time is not valid.');
    }
    const game: PlannedGame = {
      homeTeamId: input.homeTeamId,
      awayTeamId: input.awayTeamId,
      fieldId: field.id,
      startsAt,
      durationMinutes: input.durationMinutes,
    };

    const games = await loadDraftGames(db, draft.id);
    if (input.draftGameId && !games.some((other) => other.id === input.draftGameId)) {
      return serviceError('not_found', 'Game not found.');
    }
    const others = games.filter((other) => other.id !== input.draftGameId);
    const allFields = await loadAllFields(db, actorUserId, leagueId);
    if (!allFields.ok) return allFields;
    const booked = await loadBookedFor(db, leagueId, draft, [...others, game], teams);

    const check = checkPlannedGame(
      game,
      others,
      booked,
      draft.settings,
      toScheduleFields(allFields.data),
    );
    if (check.blocking === 'field_overlap') {
      return serviceError('conflict', `${field.displayName} already has a game at that time.`);
    }
    if (check.blocking === 'team_overlap') {
      const name = teamName.get(busyTeamId(game, others, booked));
      return serviceError('conflict', `${name} already has a game at that time.`);
    }

    const row = {
      home_team_id: game.homeTeamId,
      away_team_id: game.awayTeamId,
      field_id: game.fieldId,
      starts_at: game.startsAt,
      duration_minutes: game.durationMinutes,
    };
    if (input.draftGameId) {
      const { error } = await db
        .from('league_schedule_draft_games')
        .update(row)
        .eq('id', input.draftGameId)
        .eq('draft_id', draft.id);
      if (error) throw error;
      return serviceOk({ draftGameId: input.draftGameId });
    }
    const { data, error } = await db
      .from('league_schedule_draft_games')
      .insert({ ...row, draft_id: draft.id })
      .select('id')
      .single();
    if (error || !data) throw error ?? new Error('Draft game insert returned no row.');
    return serviceOk({ draftGameId: (data as { id: string }).id });
  } catch (error) {
    return failed('saveDraftGame', leagueId, actorUserId, error);
  }
}

export async function removeDraftGame(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<null>> {
  const parsed = draftGameIdInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { leagueId, draftGameId } = parsed.data;

  const access = await authorizeAdmin(db, actorUserId, leagueId);
  if (!access.ok) return access;

  try {
    const draftId = await loadOpenDraftId(db, leagueId);
    if (!draftId) return serviceError('not_found', NO_DRAFT);
    const { data, error } = await db
      .from('league_schedule_draft_games')
      .delete()
      .eq('id', draftGameId)
      .eq('draft_id', draftId)
      .select('id');
    if (error) throw error;
    if (!data || (data as unknown[]).length === 0)
      return serviceError('not_found', 'Game not found.');
    return serviceOk(null);
  } catch (error) {
    return failed('removeDraftGame', leagueId, actorUserId, error);
  }
}

export async function discardScheduleDraft(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<null>> {
  const parsed = leagueIdInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { leagueId } = parsed.data;

  const access = await authorizeAdmin(db, actorUserId, leagueId);
  if (!access.ok) return access;

  try {
    const draftId = await loadOpenDraftId(db, leagueId);
    if (!draftId) return serviceError('not_found', NO_DRAFT);
    const { error } = await db
      .from('league_schedule_drafts')
      .update({ status: 'discarded' })
      .eq('id', draftId)
      .eq('status', 'draft');
    if (error) throw error;
    return serviceOk(null);
  } catch (error) {
    return failed('discardScheduleDraft', leagueId, actorUserId, error);
  }
}

// ── Publish ──────────────────────────────────────────────────────────────────

/** "Sat 3 Apr 9:00 Riverside Park – Field 1", in the field's zone. */
function gameLabel(game: PlannedGame, field: PlayingField | undefined): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: field?.timeZone ?? 'UTC',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(game.startsAt));
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((candidate) => candidate.type === type)?.value ?? '';
  const when = `${part('weekday')} ${part('day')} ${part('month')} ${Number(part('hour'))}:${part('minute')}`;
  return `${when} ${field?.displayName ?? 'No field'}`;
}

/** The answer for a create_league_games refusal, or null for an unexpected error. */
function refusedPublish<T>(error: unknown): ServiceResult<T> | null {
  const { code, hint } = (error ?? {}) as { code?: string; hint?: string };
  if (code === '23P01' || hint === 'team_double_booked') {
    return serviceError('conflict', NOTHING_CREATED);
  }
  if (hint === 'draft_not_open') {
    return serviceError('conflict', 'This schedule draft is no longer open. Reload and try again.');
  }
  return null;
}

export async function publishScheduleDraft(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ gamesCreated: number }>> {
  const parsed = leagueIdInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { leagueId } = parsed.data;

  const access = await authorizeAdmin(db, actorUserId, leagueId);
  if (!access.ok) return access;

  try {
    const schedulesGames = await loadSchedulesGames(db, leagueId);
    if (schedulesGames === null) return serviceError('not_found', 'League not found.');
    if (!schedulesGames) return serviceError('invalid', 'Turn on league scheduling first.');
    const draft = await loadOpenDraft(db, leagueId);
    if (!draft) return serviceError('not_found', 'There is no schedule draft to publish.');
    const games = await loadDraftGames(db, draft.id);
    if (games.length === 0) return serviceError('invalid', 'The draft has no games to publish.');

    const allFields = await loadAllFields(db, actorUserId, leagueId);
    if (!allFields.ok) return allFields;
    const fieldsById = new Map(allFields.data.map((field) => [field.id, field]));

    const offField = games.filter((game) => !fieldsById.get(game.fieldId)?.isActive);
    if (offField.length > 0) {
      const labels = offField.map((game) => gameLabel(game, fieldsById.get(game.fieldId)));
      return serviceError(
        'invalid',
        `These games are on a field that is no longer available: ${labels.join('; ')}.`,
      );
    }

    const teams = await loadLeagueTeams(db, leagueId);
    const booked = await loadBookedFor(db, leagueId, draft, games, teams);
    const checked = checkGames(games, booked, draft.settings, toScheduleFields(allFields.data));
    const clashing = checked.filter((game) => game.check.blocking !== null);
    if (clashing.length > 0) {
      const labels = clashing.map((game) => gameLabel(game, fieldsById.get(game.fieldId)));
      return serviceError(
        'conflict',
        `These games now clash with another game: ${labels.join('; ')}. Move or remove them, then publish.`,
      );
    }

    const toCreate: LeagueGameToCreate[] = games.map((game) => {
      const field = fieldsById.get(game.fieldId)!;
      return {
        homeTeamId: game.homeTeamId,
        awayTeamId: game.awayTeamId,
        scheduledAt: game.startsAt,
        durationMinutes: game.durationMinutes,
        field,
        timeZone: field.timeZone,
      };
    });
    const rows = await buildLeagueGameRows(db, leagueId, draft.season, toCreate);
    if (!rows.ok) return rows;

    const { data, error } = await db.rpc('create_league_games', {
      p_league_id: leagueId,
      p_season: draft.season,
      p_actor: actorUserId,
      p_games: rows.data,
      p_draft_id: draft.id,
    });
    if (error) {
      const refused = refusedPublish<never>(error);
      if (refused) return refused;
      throw error;
    }
    return serviceOk({ gamesCreated: Array.isArray(data) ? data.length : 0 });
  } catch (error) {
    return failed('publishScheduleDraft', leagueId, actorUserId, error);
  }
}

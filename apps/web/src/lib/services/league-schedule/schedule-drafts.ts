import type { SupabaseClient } from '@supabase/supabase-js';
import {
  checkPlannedGame,
  draftGameIdInputSchema,
  draftActionInputSchema,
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
import { concurrentWriteRefusal } from '../write-conflict';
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
 * nothing, so every load and the publish check them against live games. Every
 * write goes through a database function that locks the draft and bumps its
 * `revision` (`replace_league_schedule_draft`, `save_/remove_league_schedule_draft_game`,
 * `discard_league_schedule_draft`, `create_league_games`), so publish and
 * discard act only on the revision the admin reviewed. League admins generate,
 * edit, discard and publish; any league staff read. Reads live in
 * `schedule-data.ts`. Called by the web schedule builder's actions and page
 * (there are no mobile routes for it yet).
 */

const AREA = 'league.schedule';
const ADMIN_ONLY = 'Only league admins can change the league schedule.';
const SOMETHING_WRONG = 'Something went wrong. Please try again.';
const NO_DRAFT = 'There is no open schedule draft.';
const NOTHING_CREATED =
  'The schedule changed while you were publishing. Nothing was created; review the draft and try again.';
const DRAFT_CHANGED = 'This draft changed. Reload and review it again.';
const DRAFT_CLOSED = 'This schedule draft is no longer open. Reload and try again.';
const DRAFT_STARTED = 'A schedule draft was just started. Reload and try again.';
const FIELD_TURNED_OFF = 'A field in this draft is no longer active. Reload and review it again.';
const FIELD_CHANGED = 'A field in this draft changed. Reload and review it again.';
const GAME_NOT_FOUND = 'Game not found.';
/** The publish call's answer was lost: the games may or may not have been created. */
export const PUBLISH_OUTCOME_UNKNOWN =
  'The publish could not be confirmed. Check League Games for this season before publishing again.';
const MS_PER_MINUTE = 60 * 1000;

export type DraftGameView = PlannedGame & { id: string; check: DraftCheck };
export type ScheduleDraftView = {
  draftId: string | null;
  /** The open draft's `revision`, sent back by publish and discard; null without one. */
  revision: number | null;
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

function hintOf(error: unknown): string | undefined {
  return (error as { hint?: string } | null)?.hint;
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
        revision: null,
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
      revision: draft.revision,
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

/**
 * Discards a draft a re-run opened by mistake. Best effort: the re-run already
 * answers a conflict, so a failure is reported and otherwise ignored.
 */
async function discardStrayDraft(
  db: SupabaseClient,
  leagueId: string,
  actorUserId: string,
  draftId: string,
): Promise<void> {
  try {
    const { error } = await db.rpc('discard_league_schedule_draft', {
      p_league_id: leagueId,
      p_draft_id: draftId,
      p_expected_revision: null,
    });
    if (error) throw error;
  } catch (error) {
    reportError(AREA, error, {
      userId: actorUserId,
      details: { action: 'generateScheduleDraft discard stray draft', leagueId, draftId },
    });
  }
}

/**
 * Puts the run's settings and games on the league's open draft (created when
 * there is none) in one `replace_league_schedule_draft` call: all or nothing,
 * and the draft's revision moves, so a publish or discard of the old draft is
 * refused from here on. `openDraftId` is the draft open when the run started:
 * if the function answers with another one, that draft was published or
 * discarded meanwhile and the function opened a new draft from games computed
 * before (they would repeat a just-published schedule), so the new draft is
 * discarded and the run answers a conflict.
 */
async function replaceDraft(
  db: SupabaseClient,
  leagueId: string,
  actorUserId: string,
  settings: ScheduleSettings,
  games: PlannedGame[],
  openDraftId: string | null,
): Promise<ServiceResult<string>> {
  const { data, error } = await db.rpc('replace_league_schedule_draft', {
    p_league_id: leagueId,
    p_season: settings.season,
    p_settings: settings,
    p_games: games.map((game) => ({
      home_team_id: game.homeTeamId,
      away_team_id: game.awayTeamId,
      field_id: game.fieldId,
      starts_at: game.startsAt,
      duration_minutes: game.durationMinutes,
    })),
    p_actor: actorUserId,
  });
  // Another run opened the league's draft and it closed before this one could take it.
  if (hintOf(error) === 'draft_changed') return serviceError('conflict', DRAFT_STARTED);
  const concurrent = concurrentWriteRefusal<string>(error);
  if (concurrent) return concurrent;
  if (error) throw error;
  const draftId = (data as { draft_id?: string } | null)?.draft_id;
  if (!draftId) throw new Error('replace_league_schedule_draft returned no draft.');
  if (openDraftId !== null && draftId !== openDraftId) {
    await discardStrayDraft(db, leagueId, actorUserId, draftId);
    return serviceError('conflict', DRAFT_CHANGED);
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

    // Read before the games are computed: a re-run that ends up on another draft lost a race.
    const [openDraftId, teams, divisions] = await Promise.all([
      loadOpenDraftId(db, leagueId),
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

    const saved = await replaceDraft(
      db,
      leagueId,
      actorUserId,
      settings,
      result.games,
      openDraftId,
    );
    if (!saved.ok) return saved;
    return serviceOk({ draftId: saved.data });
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

/** The answer for a draft-game write the database refused, or null for an unexpected error. */
function refusedDraftGameWrite<T>(
  error: unknown,
  draftNotOpen: ServiceResult<T>,
): ServiceResult<T> | null {
  const hint = hintOf(error);
  if (hint === 'draft_not_open') return draftNotOpen;
  if (hint === 'draft_changed') return serviceError('conflict', DRAFT_CHANGED);
  if (hint === 'draft_game_not_found') return serviceError('not_found', GAME_NOT_FOUND);
  return concurrentWriteRefusal(error);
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
    if (input.draftId !== undefined && input.draftId !== draft.id) {
      return serviceError('conflict', DRAFT_CHANGED);
    }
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
      return serviceError('not_found', GAME_NOT_FOUND);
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

    const { data, error } = await db.rpc('save_league_schedule_draft_game', {
      p_league_id: leagueId,
      p_draft_game_id: input.draftGameId ?? null,
      // The draft the game was checked against: refused (draft_changed) if another one is open now.
      p_draft_id: draft.id,
      p_game: {
        home_team_id: game.homeTeamId,
        away_team_id: game.awayTeamId,
        field_id: game.fieldId,
        starts_at: game.startsAt,
        duration_minutes: game.durationMinutes,
      },
    });
    if (error) {
      // The draft was open when it was read above, so it closed meanwhile.
      const refused = refusedDraftGameWrite<{ draftGameId: string }>(
        error,
        serviceError('conflict', DRAFT_CLOSED),
      );
      if (refused) return refused;
      throw error;
    }
    const draftGameId = (data as { draft_game_id?: string } | null)?.draft_game_id;
    if (!draftGameId) throw new Error('save_league_schedule_draft_game returned no game.');
    return serviceOk({ draftGameId });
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
  const { leagueId, draftId, draftGameId } = parsed.data;

  const access = await authorizeAdmin(db, actorUserId, leagueId);
  if (!access.ok) return access;

  try {
    const { error } = await db.rpc('remove_league_schedule_draft_game', {
      p_league_id: leagueId,
      p_draft_game_id: draftGameId,
      // The draft the builder showed: refused (draft_changed) if another one is open now.
      p_draft_id: draftId ?? null,
    });
    if (error) {
      const refused = refusedDraftGameWrite<null>(error, serviceError('not_found', NO_DRAFT));
      if (refused) return refused;
      throw error;
    }
    return serviceOk(null);
  } catch (error) {
    return failed('removeDraftGame', leagueId, actorUserId, error);
  }
}

/**
 * Discards the open draft through `discard_league_schedule_draft`. With
 * `draftId` and `revision` (the builder sends both) it discards only that draft
 * at that revision; without them (the error page, where the draft cannot load)
 * whichever draft is open.
 */
export async function discardScheduleDraft(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<null>> {
  const parsed = draftActionInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { leagueId, draftId: reviewedId, revision } = parsed.data;

  const access = await authorizeAdmin(db, actorUserId, leagueId);
  if (!access.ok) return access;

  try {
    const { data, error } = await db.rpc('discard_league_schedule_draft', {
      p_league_id: leagueId,
      p_draft_id: reviewedId ?? null,
      p_expected_revision: revision ?? null,
    });
    if (hintOf(error) === 'draft_changed') return serviceError('conflict', DRAFT_CHANGED);
    const concurrent = concurrentWriteRefusal<null>(error);
    if (concurrent) return concurrent;
    if (error) throw error;
    if ((data as { discarded?: boolean } | null)?.discarded !== true) {
      return serviceError('not_found', NO_DRAFT);
    }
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
  if (hint === 'draft_not_open') return serviceError('conflict', DRAFT_CLOSED);
  if (hint === 'draft_changed') return serviceError('conflict', DRAFT_CHANGED);
  if (hint === 'field_not_active') return serviceError('conflict', FIELD_TURNED_OFF);
  if (hint === 'field_changed' || hint === 'field_not_usable_by_league') {
    return serviceError('conflict', FIELD_CHANGED);
  }
  return concurrentWriteRefusal(error);
}

/** Draft games on a field that is gone or turned off, as a refusal; null when every field is usable. */
function offFieldRefusal<T>(
  games: PlannedGame[],
  fieldsById: Map<string, PlayingField>,
): ServiceResult<T> | null {
  const offField = games.filter((game) => !fieldsById.get(game.fieldId)?.isActive);
  if (offField.length === 0) return null;
  const labels = offField.map((game) => gameLabel(game, fieldsById.get(game.fieldId)));
  return serviceError(
    'invalid',
    `These games are on a field that is no longer available: ${labels.join('; ')}.`,
  );
}

/**
 * Whether a failed publish call reached the database: an error with a code is
 * Postgres's or PostgREST's answer, so the transaction rolled back. One without
 * (a dropped connection, a gateway timeout) may have committed.
 */
function databaseAnswered(error: unknown): boolean {
  const { code } = (error ?? {}) as { code?: unknown };
  return typeof code === 'string' && code !== '';
}

/**
 * Publishes the open draft. With `draftId` and `revision` (the builder sends
 * both) it publishes only the draft the admin reviewed. The draft row (id,
 * season, revision) is read first, then its games; the checks against live
 * games and fields name the games that would fail, and `create_league_games`
 * then refuses the draft if its revision moved since that read (an edit
 * meanwhile) or a field was turned off, all in one transaction.
 */
export async function publishScheduleDraft(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ gamesCreated: number }>> {
  const parsed = draftActionInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { leagueId, draftId: reviewedId, revision } = parsed.data;

  const access = await authorizeAdmin(db, actorUserId, leagueId);
  if (!access.ok) return access;

  try {
    const schedulesGames = await loadSchedulesGames(db, leagueId);
    if (schedulesGames === null) return serviceError('not_found', 'League not found.');
    if (!schedulesGames) return serviceError('invalid', 'Turn on league scheduling first.');
    const draft = await loadOpenDraft(db, leagueId);
    if (!draft) return serviceError('not_found', 'There is no schedule draft to publish.');
    if (
      (reviewedId !== undefined && reviewedId !== draft.id) ||
      (revision !== undefined && revision !== draft.revision)
    ) {
      return serviceError('conflict', DRAFT_CHANGED);
    }
    const games = await loadDraftGames(db, draft.id);
    if (games.length === 0) return serviceError('invalid', 'The draft has no games to publish.');

    const allFields = await loadAllFields(db, actorUserId, leagueId);
    if (!allFields.ok) return allFields;
    const fieldsById = new Map(allFields.data.map((field) => [field.id, field]));
    const offField = offFieldRefusal<{ gamesCreated: number }>(games, fieldsById);
    if (offField) return offField;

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

    return await callCreateLeagueGames(db, actorUserId, leagueId, draft, rows.data);
  } catch (error) {
    return failed('publishScheduleDraft', leagueId, actorUserId, error);
  }
}

/**
 * The publish call. A database refusal answers as before; a call whose answer
 * never arrived answers `unavailable` with `PUBLISH_OUTCOME_UNKNOWN`, since the
 * games may exist.
 */
async function callCreateLeagueGames(
  db: SupabaseClient,
  actorUserId: string,
  leagueId: string,
  draft: OpenDraft,
  rows: unknown[],
): Promise<ServiceResult<{ gamesCreated: number }>> {
  const outcomeUnknown = (error: unknown): ServiceResult<{ gamesCreated: number }> => {
    reportError(AREA, error, {
      userId: actorUserId,
      details: {
        action: 'publishScheduleDraft',
        leagueId,
        draftId: draft.id,
        revision: draft.revision,
        outcome: 'unknown',
      },
    });
    return serviceError('unavailable', PUBLISH_OUTCOME_UNKNOWN);
  };
  let response: { data: unknown; error: unknown };
  try {
    response = await db.rpc('create_league_games', {
      p_league_id: leagueId,
      p_season: draft.season,
      p_actor: actorUserId,
      p_games: rows,
      p_draft_id: draft.id,
      p_expected_revision: draft.revision,
    });
  } catch (error) {
    return outcomeUnknown(error);
  }
  const { data, error } = response;
  if (error) {
    const refused = refusedPublish<{ gamesCreated: number }>(error);
    if (refused) return refused;
    if (!databaseAnswered(error)) return outcomeUnknown(error);
    return failed('publishScheduleDraft', leagueId, actorUserId, error);
  }
  return serviceOk({ gamesCreated: Array.isArray(data) ? data.length : 0 });
}

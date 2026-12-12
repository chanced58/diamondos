import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import {
  ageOn,
  questionsForLeague,
  registrationDecisionSchema,
  registrationPaidSchema,
  type RegistrationAnswer,
  type RegistrationQuestion,
} from '@baseball/shared';
import { reportError } from '@/lib/errors/report-error';
import { STALE_EDIT_MESSAGE } from '../player-development/messages';
import { authorizeLeagueStaff } from '../league-admin/authorize';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '../result';
import { inChunks, IN_CHUNK_SIZE } from '../chunked-in';
import { registrationRpcFailure } from './errors';
import type { LeagueRegistrationSettings } from './league-registration-settings';

/**
 * The league admin's review of registrations: the queue with returning-player
 * candidates, accept, reject, withdraw, paid and delete, and a player's parent
 * contact. Managers read; every write needs a league admin (platform admins
 * included) and the registration must belong to the actor's league.
 */

export const REGISTRATION_REVIEW_ERROR_AREA = 'registration.review';

export interface RegistrationRow {
  id: string;
  status: 'pending' | 'accepted' | 'rejected' | 'withdrawn';
  waitlisted: boolean;
  paid: boolean;
  paidMarkedAt: string | null;
  /** Who marked it paid; null when unpaid or the name can't be read. */
  paidMarkedByName: string | null;
  firstName: string;
  lastName: string;
  dateOfBirth: string;
  age: number;
  gender: string | null;
  parent: { firstName: string; lastName: string; email: string; phone: string };
  emergency: { name: string; phone: string };
  answers: RegistrationAnswer[];
  submittedAt: string;
  /** The database's exact timestamp text: send it back as `expectedUpdatedAt`. */
  updatedAt: string;
  playerId: string | null;
  adminNote: string | null;
  possibleDuplicate: boolean;
  candidates: {
    playerId: string;
    name: string;
    dateOfBirth: string | null;
    sameBirthdate: boolean;
    leagueName: string | null;
    teamName: string | null;
  }[];
}

export interface LeagueRegistrationAdmin {
  league: {
    id: string;
    name: string;
    organizationId: string;
    isOrganizationAdmin: boolean;
    automaticOrganization: boolean;
  };
  periods: { id: string; seasonName: string; status: string }[];
  periodId: string | null;
  settings: LeagueRegistrationSettings | null;
  questions: RegistrationQuestion[];
  rows: RegistrationRow[];
  isAdmin: boolean;
}

const loadInputSchema = z.object({ leagueId: z.string().uuid(), periodId: z.string().uuid().optional() });
const deleteInputSchema = z.object({ registrationId: z.string().uuid() });
const contactInputSchema = z.object({ leagueId: z.string().uuid(), playerId: z.string().uuid() });

const ALREADY_DECIDED = 'This registration was already decided.';
const NOT_FOUND = 'Registration not found.';

const REGISTRATION_COLUMNS =
  'id, submission_id, period_league_id, first_name, last_name, date_of_birth, gender, answers, status, waitlisted, paid, paid_marked_by, paid_marked_at, player_id, admin_note, created_at, updated_at';

/** PostgREST returns at most this many rows per request (`max_rows`). */
const PAGE_SIZE = 1000;

interface DbRegistration {
  id: string;
  submission_id: string;
  period_league_id: string;
  first_name: string;
  last_name: string;
  date_of_birth: string;
  gender: string | null;
  answers: RegistrationAnswer[] | null;
  status: RegistrationRow['status'];
  waitlisted: boolean;
  paid: boolean;
  paid_marked_by: string | null;
  paid_marked_at: string | null;
  player_id: string | null;
  admin_note: string | null;
  created_at: string;
  updated_at: string;
}

interface DbSubmission {
  id: string;
  parent_first_name: string;
  parent_last_name: string;
  parent_email: string;
  parent_phone: string;
  emergency_name: string;
  emergency_phone: string;
  created_at: string;
}

interface DbPeriodLeague {
  id: string;
  period_id: string;
  fee_cents: number | null;
  payment_instructions: string | null;
  capacity: number | null;
  updated_at: string;
}

interface DbPeriod {
  id: string;
  organization_id: string;
  season_name: string;
  status: string;
  opens_at: string;
  age_as_of: string;
}

interface DbCandidate {
  registration_id: string;
  player_id: string;
  first_name: string;
  last_name: string;
  date_of_birth: string | null;
  same_birthdate: boolean;
  league_name: string | null;
  team_name: string | null;
}

function failure<T>(error: unknown, details: Record<string, unknown>): ServiceResult<T> {
  return registrationRpcFailure(REGISTRATION_REVIEW_ERROR_AREA, error as PostgrestError, details);
}

/** Case-, accent- and outer-space-insensitive name text. */
function normalizeName(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

function duplicateKey(row: { first_name: string; last_name: string; date_of_birth: string }): string {
  return `${normalizeName(row.first_name)}|${normalizeName(row.last_name)}|${row.date_of_birth}`;
}

/** Every registration of a period league, in submit order, paged past the row cap; throws on a read error. */
async function readRegistrations(db: SupabaseClient, periodLeagueId: string): Promise<DbRegistration[]> {
  const rows: DbRegistration[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await db
      .from('registrations')
      .select(REGISTRATION_COLUMNS)
      .eq('period_league_id', periodLeagueId)
      .order('created_at')
      .order('id')
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    const page = (data ?? []) as DbRegistration[];
    rows.push(...page);
    if (page.length < PAGE_SIZE) return rows;
  }
}

/** Names of the admins who marked registrations paid; a failed read is reported and leaves them unnamed. */
async function readMarkerNames(db: SupabaseClient, userIds: string[], ctx: Record<string, unknown>): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  try {
    const profiles = await inChunks(userIds, IN_CHUNK_SIZE, async (chunk) => {
      const read = await db.from('user_profiles').select('id, first_name, last_name').in('id', chunk);
      if (read.error) throw read.error;
      return (read.data ?? []) as { id: string; first_name: string | null; last_name: string | null }[];
    });
    for (const p of profiles) {
      const name = `${p.first_name ?? ''} ${p.last_name ?? ''}`.trim();
      if (name) names.set(p.id, name);
    }
  } catch (error) {
    reportError(REGISTRATION_REVIEW_ERROR_AREA, error, { details: { ...ctx, step: 'paid-marker-names' } });
  }
  return names;
}

function newestFirst<T extends { opens_at: string }>(a: T, b: T): number {
  return Date.parse(b.opens_at) - Date.parse(a.opens_at);
}

function choosePeriod(periods: DbPeriod[], requested: string | undefined): DbPeriod | null {
  if (requested) return periods.find((p) => p.id === requested) ?? null;
  const sorted = [...periods].sort(newestFirst);
  return sorted.find((p) => p.status === 'published') ?? sorted[0] ?? null;
}

export async function loadLeagueRegistrationAdmin(
  db: SupabaseClient,
  actorUserId: string,
  input: unknown,
): Promise<ServiceResult<LeagueRegistrationAdmin>> {
  const parsed = loadInputSchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { leagueId, periodId: requestedPeriodId } = parsed.data;
  const access = await authorizeLeagueStaff(db, actorUserId, leagueId, { requireAdmin: false, allowPlatformAdmin: true });
  if (!access.ok) return access;
  const ctx = { leagueId, actorUserId };

  const leagueRead = await db
    .from('leagues')
    .select('id, name, organization_id, registration_age_min, registration_age_max')
    .eq('id', leagueId)
    .maybeSingle();
  if (leagueRead.error) return failure(leagueRead.error, { ...ctx, step: 'league' });
  const league = leagueRead.data as {
    id: string;
    name: string;
    organization_id: string;
    registration_age_min: number | null;
    registration_age_max: number | null;
  } | null;
  if (!league) return serviceError('not_found', 'League not found.');

  const [orgRead, seatRead, plRead] = await Promise.all([
    db.from('organizations').select('id, auto_created').eq('id', league.organization_id).maybeSingle(),
    db
      .from('organization_staff')
      .select('id')
      .eq('organization_id', league.organization_id)
      .eq('user_id', actorUserId)
      .eq('is_active', true)
      .maybeSingle(),
    db
      .from('registration_period_leagues')
      .select('id, period_id, fee_cents, payment_instructions, capacity, updated_at')
      .eq('league_id', leagueId),
  ]);
  if (orgRead.error) return failure(orgRead.error, { ...ctx, step: 'organization' });
  if (seatRead.error) return failure(seatRead.error, { ...ctx, step: 'organization-seat' });
  if (plRead.error) return failure(plRead.error, { ...ctx, step: 'period-leagues' });
  const periodLeagues = (plRead.data ?? []) as DbPeriodLeague[];

  let periods: DbPeriod[] = [];
  if (periodLeagues.length > 0) {
    const periodRead = await db
      .from('registration_periods')
      .select('id, organization_id, season_name, status, opens_at, age_as_of')
      .in('id', periodLeagues.map((pl) => pl.period_id));
    if (periodRead.error) return failure(periodRead.error, { ...ctx, step: 'periods' });
    // A league that moved to another organization no longer reviews the old one's periods.
    periods = ((periodRead.data ?? []) as DbPeriod[]).filter((p) => p.organization_id === league.organization_id);
  }

  const base = {
    league: {
      id: league.id,
      name: league.name,
      organizationId: league.organization_id,
      isOrganizationAdmin: Boolean(seatRead.data),
      automaticOrganization: Boolean((orgRead.data as { auto_created: boolean } | null)?.auto_created),
    },
    periods: [...periods].sort(newestFirst).map((p) => ({ id: p.id, seasonName: p.season_name, status: p.status })),
    isAdmin: access.data.isLeagueAdmin,
  };

  const period = choosePeriod(periods, requestedPeriodId);
  if (!period) {
    if (requestedPeriodId) return serviceError('not_found', 'This league is not part of that registration period.');
    return serviceOk({ ...base, periodId: null, settings: null, questions: [], rows: [] });
  }
  const periodLeague = periodLeagues.find((pl) => pl.period_id === period.id)!;

  const [questionRead, registrationRead] = await Promise.all([
    db
      .from('registration_questions')
      .select('id, label, help_text, kind, options, required, league_ids, sort_order')
      .eq('period_id', period.id),
    readRegistrations(db, periodLeague.id).then(
      (rows) => ({ rows, error: null }),
      (error: unknown) => ({ rows: [] as DbRegistration[], error }),
    ),
  ]);
  if (questionRead.error) return failure(questionRead.error, { ...ctx, step: 'questions' });
  if (registrationRead.error) return failure(registrationRead.error, { ...ctx, step: 'registrations' });

  const questions = questionsForLeague(
    ((questionRead.data ?? []) as {
      id: string;
      label: string;
      help_text: string | null;
      kind: RegistrationQuestion['kind'];
      options: string[] | null;
      required: boolean;
      league_ids: string[] | null;
      sort_order: number;
    }[])
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((q) => ({
        id: q.id,
        label: q.label,
        helpText: q.help_text,
        kind: q.kind,
        options: q.options ?? [],
        required: q.required,
        leagueIds: q.league_ids,
      })),
    leagueId,
  );

  const registrations = registrationRead.rows.sort(
    (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at),
  );
  const submissionIds = [...new Set(registrations.map((r) => r.submission_id))];
  const pendingIds = registrations.filter((r) => r.status === 'pending').map((r) => r.id);

  const submissions = new Map<string, DbSubmission>();
  try {
    // The ids go in the URL, so a long queue is read in chunks.
    const found = await inChunks(submissionIds, IN_CHUNK_SIZE, async (chunk) => {
      const read = await db
        .from('registration_submissions')
        .select('id, parent_first_name, parent_last_name, parent_email, parent_phone, emergency_name, emergency_phone, created_at')
        .in('id', chunk);
      if (read.error) throw read.error;
      return (read.data ?? []) as DbSubmission[];
    });
    for (const s of found) submissions.set(s.id, s);
  } catch (error) {
    return failure(error, { ...ctx, step: 'submissions' });
  }

  const candidatesByRegistration = new Map<string, DbCandidate[]>();
  try {
    // At most five candidates each: a chunk of IN_CHUNK_SIZE (200) answers at most 1,000 rows, the row cap.
    const candidates = await inChunks(pendingIds, IN_CHUNK_SIZE, async (chunk) => {
      const read = await db.rpc('registration_match_candidates', { p_registration_ids: chunk });
      if (read.error) throw read.error;
      return (read.data ?? []) as DbCandidate[];
    });
    for (const c of candidates) {
      const list = candidatesByRegistration.get(c.registration_id) ?? [];
      list.push(c);
      candidatesByRegistration.set(c.registration_id, list);
    }
  } catch (error) {
    return failure(error, { ...ctx, step: 'candidates' });
  }

  const markerIds = [...new Set(registrations.flatMap((r) => (r.paid && r.paid_marked_by ? [r.paid_marked_by] : [])))];
  const markerNames = await readMarkerNames(db, markerIds, ctx);

  const keyCounts = new Map<string, number>();
  for (const r of registrations) {
    if (r.status === 'rejected') continue;
    const key = duplicateKey(r);
    keyCounts.set(key, (keyCounts.get(key) ?? 0) + 1);
  }

  const rows: RegistrationRow[] = registrations.flatMap((r) => {
    const submission = submissions.get(r.submission_id);
    if (!submission) return [];
    return [
      {
        id: r.id,
        status: r.status,
        waitlisted: r.waitlisted,
        paid: r.paid,
        paidMarkedAt: r.paid_marked_at,
        paidMarkedByName: r.paid && r.paid_marked_by ? (markerNames.get(r.paid_marked_by) ?? null) : null,
        firstName: r.first_name,
        lastName: r.last_name,
        dateOfBirth: r.date_of_birth,
        age: ageOn(r.date_of_birth, period.age_as_of),
        gender: r.gender,
        parent: {
          firstName: submission.parent_first_name,
          lastName: submission.parent_last_name,
          email: submission.parent_email,
          phone: submission.parent_phone,
        },
        emergency: { name: submission.emergency_name, phone: submission.emergency_phone },
        answers: r.answers ?? [],
        submittedAt: submission.created_at,
        updatedAt: r.updated_at,
        playerId: r.player_id,
        adminNote: r.admin_note,
        // Another non-rejected registration of this league's period has the same child.
        possibleDuplicate: r.status !== 'rejected' && (keyCounts.get(duplicateKey(r)) ?? 0) > 1,
        candidates: (candidatesByRegistration.get(r.id) ?? []).map((c) => ({
          playerId: c.player_id,
          name: `${c.first_name} ${c.last_name}`.trim(),
          dateOfBirth: c.date_of_birth,
          sameBirthdate: c.same_birthdate,
          leagueName: c.league_name,
          teamName: c.team_name,
        })),
      },
    ];
  });

  return serviceOk({
    ...base,
    periodId: period.id,
    settings: {
      leagueId,
      periodId: period.id,
      ageMin: league.registration_age_min,
      ageMax: league.registration_age_max,
      feeCents: periodLeague.fee_cents,
      paymentInstructions: periodLeague.payment_instructions,
      capacity: periodLeague.capacity,
      updatedAt: periodLeague.updated_at,
    },
    questions,
    rows,
  });
}

interface OwnedRegistration {
  id: string;
  status: RegistrationRow['status'];
  submission_id: string;
  leagueId: string;
}

/** The registration and the league it belongs to, after the actor is checked as that league's admin. */
async function authorizeRegistration(
  db: SupabaseClient,
  actorUserId: string,
  registrationId: string,
  step: string,
): Promise<ServiceResult<OwnedRegistration>> {
  const ctx = { registrationId, actorUserId, step };
  const regRead = await db
    .from('registrations')
    .select('id, status, submission_id, period_league_id')
    .eq('id', registrationId)
    .maybeSingle();
  if (regRead.error) return failure(regRead.error, ctx);
  const reg = regRead.data as { id: string; status: RegistrationRow['status']; submission_id: string; period_league_id: string } | null;
  if (!reg) return serviceError('not_found', NOT_FOUND);

  const plRead = await db.from('registration_period_leagues').select('league_id').eq('id', reg.period_league_id).maybeSingle();
  if (plRead.error) return failure(plRead.error, ctx);
  const leagueId = (plRead.data as { league_id: string } | null)?.league_id;
  if (!leagueId) return serviceError('not_found', NOT_FOUND);

  const access = await authorizeLeagueStaff(db, actorUserId, leagueId, { requireAdmin: true, allowPlatformAdmin: true });
  if (!access.ok) return access;
  return serviceOk({ id: reg.id, status: reg.status, submission_id: reg.submission_id, leagueId });
}

export async function acceptRegistration(
  db: SupabaseClient,
  actorUserId: string,
  input: unknown,
): Promise<ServiceResult<{ playerId: string }>> {
  const parsed = registrationDecisionSchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const v = parsed.data;
  const owned = await authorizeRegistration(db, actorUserId, v.registrationId, 'accept-read');
  if (!owned.ok) return owned;

  const { data, error } = await db.rpc('accept_registration', {
    p_registration_id: v.registrationId,
    p_player_id: v.playerId ?? null,
    p_actor: actorUserId,
    p_expected_updated_at: v.expectedUpdatedAt,
  });
  if (error) return failure(error, { registrationId: v.registrationId, actorUserId, step: 'accept' });
  const playerId = data as string;

  if (v.note) {
    const { error: noteError } = await db.from('registrations').update({ admin_note: v.note }).eq('id', v.registrationId);
    // The player is already created: a lost note doesn't undo the acceptance.
    if (noteError) failure(noteError, { registrationId: v.registrationId, actorUserId, step: 'accept-note' });
  }
  return serviceOk({ playerId });
}

async function decidePending(
  db: SupabaseClient,
  actorUserId: string,
  input: unknown,
  status: 'rejected' | 'withdrawn',
): Promise<ServiceResult<true>> {
  const parsed = registrationDecisionSchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const v = parsed.data;
  const owned = await authorizeRegistration(db, actorUserId, v.registrationId, `${status}-read`);
  if (!owned.ok) return owned;
  if (owned.data.status !== 'pending') return serviceError('conflict', ALREADY_DECIDED);

  const patch: Record<string, unknown> = {
    status,
    decided_by: actorUserId,
    decided_at: new Date().toISOString(),
  };
  if (v.note) patch.admin_note = v.note;
  const { data, error } = await db
    .from('registrations')
    .update(patch)
    .eq('id', v.registrationId)
    .eq('status', 'pending')
    .eq('updated_at', v.expectedUpdatedAt)
    .select('id');
  if (error) return failure(error, { registrationId: v.registrationId, actorUserId, step: status });
  if (((data ?? []) as unknown[]).length === 0) return serviceError('conflict', STALE_EDIT_MESSAGE);
  return serviceOk(true);
}

export function rejectRegistration(db: SupabaseClient, actorUserId: string, input: unknown): Promise<ServiceResult<true>> {
  return decidePending(db, actorUserId, input, 'rejected');
}

export function withdrawRegistration(db: SupabaseClient, actorUserId: string, input: unknown): Promise<ServiceResult<true>> {
  return decidePending(db, actorUserId, input, 'withdrawn');
}

export async function setRegistrationPaid(
  db: SupabaseClient,
  actorUserId: string,
  input: unknown,
): Promise<ServiceResult<true>> {
  const parsed = registrationPaidSchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const v = parsed.data;
  const owned = await authorizeRegistration(db, actorUserId, v.registrationId, 'paid-read');
  if (!owned.ok) return owned;
  if (owned.data.status === 'rejected') {
    return serviceError('conflict', "A rejected registration can't be marked paid.");
  }

  const { data, error } = await db
    .from('registrations')
    .update({
      paid: v.paid,
      paid_marked_by: v.paid ? actorUserId : null,
      paid_marked_at: v.paid ? new Date().toISOString() : null,
    })
    .eq('id', v.registrationId)
    .eq('updated_at', v.expectedUpdatedAt)
    .select('id');
  if (error) return failure(error, { registrationId: v.registrationId, actorUserId, step: 'paid' });
  if (((data ?? []) as unknown[]).length === 0) return serviceError('conflict', STALE_EDIT_MESSAGE);
  return serviceOk(true);
}

/** Deletes a rejected or withdrawn registration, and its submission once no registration is left on it. */
export async function deleteRegistration(
  db: SupabaseClient,
  actorUserId: string,
  input: unknown,
): Promise<ServiceResult<true>> {
  const parsed = deleteInputSchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { registrationId } = parsed.data;
  const owned = await authorizeRegistration(db, actorUserId, registrationId, 'delete-read');
  if (!owned.ok) return owned;
  if (owned.data.status !== 'rejected' && owned.data.status !== 'withdrawn') {
    return serviceError('conflict', 'Only rejected or withdrawn registrations can be deleted.');
  }
  const ctx = { registrationId, actorUserId };

  const { error } = await db.from('registrations').delete().eq('id', registrationId);
  if (error) return failure(error, { ...ctx, step: 'delete' });

  const remaining = await db.from('registrations').select('id').eq('submission_id', owned.data.submission_id);
  if (remaining.error) return failure(remaining.error, { ...ctx, step: 'delete-remaining' });
  if (((remaining.data ?? []) as unknown[]).length === 0) {
    const { error: submissionError } = await db.from('registration_submissions').delete().eq('id', owned.data.submission_id);
    if (submissionError) return failure(submissionError, { ...ctx, step: 'delete-submission' });
  }
  return serviceOk(true);
}

/**
 * The parent contact on the newest accepted registration of a player in this
 * league, among the periods of the league's current organization (as the
 * queue); null when there is none.
 */
export async function loadRegistrationContactForPlayer(
  db: SupabaseClient,
  actorUserId: string,
  input: unknown,
): Promise<ServiceResult<{ parentName: string; parentEmail: string; parentPhone: string } | null>> {
  const parsed = contactInputSchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { leagueId, playerId } = parsed.data;
  const access = await authorizeLeagueStaff(db, actorUserId, leagueId, { requireAdmin: false, allowPlatformAdmin: true });
  if (!access.ok) return access;
  const ctx = { leagueId, playerId, actorUserId };

  const [leagueRead, plRead] = await Promise.all([
    db.from('leagues').select('organization_id').eq('id', leagueId).maybeSingle(),
    db.from('registration_period_leagues').select('id, period_id').eq('league_id', leagueId),
  ]);
  if (leagueRead.error) return failure(leagueRead.error, { ...ctx, step: 'contact-league' });
  if (plRead.error) return failure(plRead.error, { ...ctx, step: 'contact-period-leagues' });
  const organizationId = (leagueRead.data as { organization_id: string | null } | null)?.organization_id;
  const periodLeagues = (plRead.data ?? []) as { id: string; period_id: string }[];
  if (!organizationId || periodLeagues.length === 0) return serviceOk(null);

  // A league that moved to another organization doesn't read the old one's families.
  const periodRead = await db
    .from('registration_periods')
    .select('id')
    .eq('organization_id', organizationId)
    .in('id', [...new Set(periodLeagues.map((pl) => pl.period_id))]);
  if (periodRead.error) return failure(periodRead.error, { ...ctx, step: 'contact-periods' });
  const currentPeriods = new Set(((periodRead.data ?? []) as { id: string }[]).map((p) => p.id));
  const periodLeagueIds = periodLeagues.filter((pl) => currentPeriods.has(pl.period_id)).map((pl) => pl.id);
  if (periodLeagueIds.length === 0) return serviceOk(null);

  const regRead = await db
    .from('registrations')
    .select('submission_id, created_at')
    .eq('player_id', playerId)
    .eq('status', 'accepted')
    .in('period_league_id', periodLeagueIds);
  if (regRead.error) return failure(regRead.error, { ...ctx, step: 'contact-registrations' });
  const newest = ((regRead.data ?? []) as { submission_id: string; created_at: string }[]).sort(
    (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at),
  )[0];
  if (!newest) return serviceOk(null);

  const submissionRead = await db
    .from('registration_submissions')
    .select('parent_first_name, parent_last_name, parent_email, parent_phone')
    .eq('id', newest.submission_id)
    .maybeSingle();
  if (submissionRead.error) return failure(submissionRead.error, { ...ctx, step: 'contact-submission' });
  const s = submissionRead.data as Pick<DbSubmission, 'parent_first_name' | 'parent_last_name' | 'parent_email' | 'parent_phone'> | null;
  if (!s) return serviceOk(null);
  return serviceOk({
    parentName: `${s.parent_first_name} ${s.parent_last_name}`.trim(),
    parentEmail: s.parent_email,
    parentPhone: s.parent_phone,
  });
}

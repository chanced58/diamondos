import { createHash } from 'node:crypto';
import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js';
import {
  ageOn,
  checkAnswers,
  Feature,
  questionsForLeague,
  registrationSubmissionSchema,
  type RegistrationAnswer,
  type RegistrationQuestion,
} from '@baseball/shared';
import { reportError } from '@/lib/errors/report-error';
import { loadOrganizationFeatures } from '@/lib/features/effective-features';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '../result';
import { QUESTIONS_CHANGED, WAIVER_CHANGED } from '@/lib/registration/registration-messages';
import { REGISTRATION_GENERIC_FAILURE, registrationRpcFailure } from './errors';
import { sendRegistrationConfirmation } from './registration-email';

/**
 * The public registration form for an organization and the family's submit.
 * No sign-in: the route calls these with the service-role client. See the
 * rec-league registration spec.
 */

const AREA = 'registration.public';
const MAX_AGE_YEARS = 100;
const COUNT_PAGE = 1000;

export interface PublicRegistrationForm {
  organization: { id: string; name: string; slug: string; autoCreated: boolean };
  state: 'open' | 'upcoming' | 'closed';
  period: {
    id: string;
    seasonName: string;
    opensAt: string;
    closesAt: string;
    timeZone: string;
    ageAsOf: string;
    introText: string | null;
    waiverText: string;
    contactEmail: string;
    contactPhone: string | null;
    /** Sent back with the submit: the database refuses it once the questions were replaced. */
    questionsRevision: number;
    /** Hex SHA-256 of `waiverText`, sent back when the browser can't hash the waiver itself. */
    waiverSha256: string;
  } | null;
  leagues: {
    periodLeagueId: string;
    leagueId: string;
    name: string;
    ageMin: number | null;
    ageMax: number | null;
    feeCents: number | null;
    paymentInstructions: string | null;
    waitlistOnly: boolean;
  }[];
  questions: RegistrationQuestion[];
}

/** One submitted registration with its league's fee and payment instructions, by period league id. */
export interface SubmittedRegistrationLine {
  id: string;
  periodLeagueId: string;
  leagueName: string;
  playerName: string;
  feeCents: number | null;
  paymentInstructions: string | null;
  waitlisted: boolean;
}

export interface SubmittedRegistration {
  submissionId: string;
  duplicate: boolean;
  registrations: SubmittedRegistrationLine[];
}

interface PeriodRow {
  id: string;
  organization_id: string;
  season_name: string;
  opens_at: string;
  closes_at: string;
  time_zone: string;
  age_as_of: string;
  intro_text: string | null;
  waiver_text: string;
  contact_email: string;
  contact_phone: string | null;
  questions_revision: number;
}

interface PeriodLeagueRow {
  id: string;
  league_id: string;
  is_offered: boolean;
  fee_cents: number | null;
  payment_instructions: string | null;
  capacity: number | null;
  sort_order: number;
}

interface LeagueRow {
  id: string;
  name: string;
  organization_id: string | null;
  registration_age_min: number | null;
  registration_age_max: number | null;
}

const PERIOD_COLUMNS =
  'id, organization_id, season_name, opens_at, closes_at, time_zone, age_as_of, intro_text, waiver_text, contact_email, contact_phone, questions_revision';
const PERIOD_LEAGUE_COLUMNS = 'id, league_id, is_offered, fee_cents, payment_instructions, capacity, sort_order';

function failure<T>(error: unknown, details: Record<string, unknown>): ServiceResult<T> {
  return registrationRpcFailure(AREA, error as PostgrestError, details);
}

async function readLeagues(db: SupabaseClient, leagueIds: string[]) {
  if (leagueIds.length === 0) return { leagues: new Map<string, LeagueRow>(), error: null };
  const { data, error } = await db
    .from('leagues')
    .select('id, name, organization_id, registration_age_min, registration_age_max')
    .in('id', leagueIds);
  return { leagues: new Map(((data ?? []) as LeagueRow[]).map((l) => [l.id, l])), error };
}

async function readQuestions(db: SupabaseClient, periodId: string) {
  const { data, error } = await db
    .from('registration_questions')
    .select('id, league_ids, label, help_text, kind, options, required, sort_order')
    .eq('period_id', periodId)
    .order('sort_order');
  const questions = ((data ?? []) as {
    id: string;
    league_ids: string[] | null;
    label: string;
    help_text: string | null;
    kind: RegistrationQuestion['kind'];
    options: string[] | null;
    required: boolean;
  }[]).map(
    (q): RegistrationQuestion => ({
      id: q.id,
      label: q.label,
      helpText: q.help_text,
      kind: q.kind,
      options: q.options ?? [],
      required: q.required,
      leagueIds: q.league_ids,
    }),
  );
  return { questions, error };
}

/** Pending and accepted registrations per period league (what capacity counts). */
async function countTaken(db: SupabaseClient, periodLeagueIds: string[]) {
  const taken = new Map<string, number>();
  if (periodLeagueIds.length === 0) return { taken, error: null };
  for (let from = 0; ; from += COUNT_PAGE) {
    const { data, error } = await db
      .from('registrations')
      .select('period_league_id')
      .in('period_league_id', periodLeagueIds)
      .in('status', ['pending', 'accepted'])
      .range(from, from + COUNT_PAGE - 1);
    if (error) return { taken, error };
    const rows = (data ?? []) as { period_league_id: string }[];
    for (const row of rows) taken.set(row.period_league_id, (taken.get(row.period_league_id) ?? 0) + 1);
    if (rows.length < COUNT_PAGE) return { taken, error: null };
  }
}

/** The organization's published period (open or upcoming) with what the form needs. */
export async function loadPublicRegistrationForm(
  db: SupabaseClient,
  organizationId: string,
): Promise<ServiceResult<PublicRegistrationForm>> {
  const ctx = { organizationId };
  const [orgRead, periodRead] = await Promise.all([
    db.from('organizations').select('id, name, slug, auto_created').eq('id', organizationId).maybeSingle(),
    db.from('registration_periods').select(PERIOD_COLUMNS).eq('organization_id', organizationId).eq('status', 'published').maybeSingle(),
  ]);
  if (orgRead.error) return failure(orgRead.error, { ...ctx, step: 'organization' });
  if (periodRead.error) return failure(periodRead.error, { ...ctx, step: 'period' });
  const org = orgRead.data as { id: string; name: string; slug: string; auto_created: boolean } | null;
  if (!org) return serviceError('not_found', 'Organization not found.');
  const organization = { id: org.id, name: org.name, slug: org.slug, autoCreated: org.auto_created };

  const period = periodRead.data as PeriodRow | null;
  const now = Date.now();
  const state: PublicRegistrationForm['state'] =
    !period || Date.parse(period.closes_at) <= now ? 'closed' : Date.parse(period.opens_at) > now ? 'upcoming' : 'open';
  if (!period || (state === 'closed')) return serviceOk({ organization, state: 'closed', period: null, leagues: [], questions: [] });

  const plRead = await db
    .from('registration_period_leagues')
    .select(PERIOD_LEAGUE_COLUMNS)
    .eq('period_id', period.id)
    .eq('is_offered', true)
    .order('sort_order');
  if (plRead.error) return failure(plRead.error, { ...ctx, step: 'period-leagues' });
  const periodLeagues = (plRead.data ?? []) as PeriodLeagueRow[];

  const [leagueRead, takenRead, features] = await Promise.all([
    readLeagues(db, periodLeagues.map((pl) => pl.league_id)),
    countTaken(db, periodLeagues.map((pl) => pl.id)),
    loadOrganizationFeatures(db, organizationId),
  ]);
  if (leagueRead.error) return failure(leagueRead.error, { ...ctx, step: 'leagues' });
  if (takenRead.error) return failure(takenRead.error, { ...ctx, step: 'taken' });

  let questions: RegistrationQuestion[] = [];
  if (features.has(Feature.CUSTOM_REGISTRATION_FORM)) {
    const questionRead = await readQuestions(db, period.id);
    if (questionRead.error) return failure(questionRead.error, { ...ctx, step: 'questions' });
    questions = questionRead.questions;
  }

  const leagues = periodLeagues.flatMap((pl) => {
    const league = leagueRead.leagues.get(pl.league_id);
    // A league that moved to another organization is no longer offered.
    if (!league || league.organization_id !== period.organization_id) return [];
    return [
      {
        periodLeagueId: pl.id,
        leagueId: pl.league_id,
        name: league.name,
        ageMin: league.registration_age_min,
        ageMax: league.registration_age_max,
        feeCents: pl.fee_cents,
        paymentInstructions: pl.payment_instructions,
        waitlistOnly: pl.capacity !== null && (takenRead.taken.get(pl.id) ?? 0) >= pl.capacity,
      },
    ];
  });

  return serviceOk({
    organization,
    state,
    period: {
      id: period.id,
      seasonName: period.season_name,
      opensAt: period.opens_at,
      closesAt: period.closes_at,
      timeZone: period.time_zone,
      ageAsOf: period.age_as_of,
      introText: period.intro_text,
      waiverText: period.waiver_text,
      contactEmail: period.contact_email,
      contactPhone: period.contact_phone,
      questionsRevision: period.questions_revision,
      waiverSha256: waiverHash(period.waiver_text),
    },
    leagues,
    questions,
  });
}

/** Hex SHA-256 of the waiver's UTF-8 text, as the browser and `submit_registration` hash it. */
function waiverHash(waiverText: string): string {
  return createHash('sha256').update(waiverText, 'utf8').digest('hex');
}

function todayMinusYears(years: number): string {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - years);
  return d.toISOString().slice(0, 10);
}

type SubmissionInput = ReturnType<typeof registrationSubmissionSchema.parse>;

/** A stored submission's answer, built from what was stored in the family's order, never from a payload. */
async function storedSubmissionResult(
  db: SupabaseClient,
  submissionId: string,
  ctx: Record<string, unknown>,
): Promise<ServiceResult<SubmittedRegistration>> {
  const regRead = await db
    .from('registrations')
    .select('id, period_league_id, first_name, last_name, waitlisted')
    .eq('submission_id', submissionId)
    .order('ordinal')
    .order('created_at')
    .order('id');
  if (regRead.error) return failure(regRead.error, { ...ctx, step: 'stored-registrations' });
  const rows = (regRead.data ?? []) as {
    id: string;
    period_league_id: string;
    first_name: string;
    last_name: string;
    waitlisted: boolean;
  }[];
  const plIds = [...new Set(rows.map((r) => r.period_league_id))];
  const plRead = plIds.length
    ? await db.from('registration_period_leagues').select(PERIOD_LEAGUE_COLUMNS).in('id', plIds)
    : { data: [], error: null };
  if (plRead.error) return failure(plRead.error, { ...ctx, step: 'stored-period-leagues' });
  const pls = new Map(((plRead.data ?? []) as PeriodLeagueRow[]).map((pl) => [pl.id, pl]));
  const leagueRead = await readLeagues(db, [...pls.values()].map((pl) => pl.league_id));
  if (leagueRead.error) return failure(leagueRead.error, { ...ctx, step: 'stored-leagues' });

  return serviceOk({
    submissionId,
    duplicate: true,
    registrations: rows.map((r) => {
      const pl = pls.get(r.period_league_id);
      return {
        id: r.id,
        periodLeagueId: r.period_league_id,
        leagueName: (pl && leagueRead.leagues.get(pl.league_id)?.name) ?? '',
        playerName: `${r.first_name} ${r.last_name}`,
        feeCents: pl?.fee_cents ?? null,
        paymentInstructions: pl?.payment_instructions ?? null,
        waitlisted: r.waitlisted,
      };
    }),
  });
}

/**
 * A retry of a stored submit: the database answers it (even after close), and
 * the result is built from what was stored, never from the retry's payload.
 */
async function answerStoredRetry(
  db: SupabaseClient,
  period: PeriodRow,
  stored: { id: string; period_id: string },
  v: SubmissionInput,
  meta: { ipHash: string | null },
  ctx: Record<string, unknown>,
): Promise<ServiceResult<SubmittedRegistration>> {
  const { data, error } = await db.rpc('submit_registration', {
    p_period_id: v.periodId,
    p_idempotency_key: v.idempotencyKey,
    p_ip_hash: meta.ipHash,
    p_contact: {},
    p_players: [],
  });
  if (error) return failure(error, { ...ctx, step: 'retry' });
  const answer = data as { submissionId: string; duplicate: boolean };
  if (stored.period_id !== period.id || !answer.duplicate) return serviceError('failed', REGISTRATION_GENERIC_FAILURE);
  return storedSubmissionResult(db, answer.submissionId, ctx);
}

export { QUESTIONS_CHANGED, WAIVER_CHANGED };

/**
 * Stores a family's submission (`submit_registration`), then emails the parent
 * a confirmation. The email is best effort: a failure is reported, never
 * returned.
 */
export async function submitRegistration(
  db: SupabaseClient,
  input: unknown,
  meta: { ipHash: string | null },
): Promise<ServiceResult<SubmittedRegistration>> {
  const parsed = registrationSubmissionSchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const v = parsed.data;
  const ctx = { periodId: v.periodId };

  const periodRead = await db
    .from('registration_periods')
    .select(PERIOD_COLUMNS + ', status')
    .eq('id', v.periodId)
    .maybeSingle();
  if (periodRead.error) return failure(periodRead.error, { ...ctx, step: 'period' });
  const period = periodRead.data as (PeriodRow & { status: string }) | null;
  if (!period) return serviceError('conflict', 'Registration is closed.');

  // A retry of a stored submit gets the stored answer, even once the period closed.
  const storedRead = await db
    .from('registration_submissions')
    .select('id, period_id')
    .eq('idempotency_key', v.idempotencyKey)
    .maybeSingle();
  if (storedRead.error) return failure(storedRead.error, { ...ctx, step: 'stored-submission' });
  const stored = storedRead.data as { id: string; period_id: string } | null;
  if (stored) return answerStoredRetry(db, period, stored, v, meta, ctx);

  const now = Date.now();
  if (period.status !== 'published' || Date.parse(period.opens_at) > now || Date.parse(period.closes_at) <= now) {
    return serviceError('conflict', 'Registration is closed.');
  }

  // The family accepts the waiver and answers the questions the form showed: a waiver edited or questions
  // replaced since are refused, not recorded. An early answer; submit_registration checks both again in
  // its transaction.
  if (v.waiverSha256 !== waiverHash(period.waiver_text)) return serviceError('conflict', WAIVER_CHANGED);
  if (v.questionsRevision !== period.questions_revision) return serviceError('conflict', QUESTIONS_CHANGED);

  const chosenIds = [...new Set(v.players.map((p) => p.periodLeagueId))];
  const plRead = await db
    .from('registration_period_leagues')
    .select(PERIOD_LEAGUE_COLUMNS)
    .eq('period_id', period.id)
    .in('id', chosenIds);
  if (plRead.error) return failure(plRead.error, { ...ctx, step: 'period-leagues' });
  const periodLeagues = new Map(((plRead.data ?? []) as PeriodLeagueRow[]).map((pl) => [pl.id, pl]));

  const leagueRead = await readLeagues(db, [...periodLeagues.values()].map((pl) => pl.league_id));
  if (leagueRead.error) return failure(leagueRead.error, { ...ctx, step: 'leagues' });

  const notOffered = serviceError<SubmittedRegistration>('conflict', "That league isn't taking registrations.");
  const oldest = todayMinusYears(MAX_AGE_YEARS);
  for (const player of v.players) {
    const pl = periodLeagues.get(player.periodLeagueId);
    const league = pl && leagueRead.leagues.get(pl.league_id);
    if (!pl || !pl.is_offered || !league || league.organization_id !== period.organization_id) return notOffered;
    if (player.dateOfBirth < oldest) return serviceError('invalid', `Check ${player.firstName}'s birthdate.`);
    const age = ageOn(player.dateOfBirth, period.age_as_of);
    const { registration_age_min: min, registration_age_max: max } = league;
    if ((min !== null && age < min) || (max !== null && age > max)) {
      return serviceError('invalid', `${player.firstName} isn't in the age range for ${league.name}.`);
    }
  }

  const features = await loadOrganizationFeatures(db, period.organization_id);
  let questions: RegistrationQuestion[] = [];
  if (features.has(Feature.CUSTOM_REGISTRATION_FORM)) {
    const questionRead = await readQuestions(db, period.id);
    if (questionRead.error) return failure(questionRead.error, { ...ctx, step: 'questions' });
    questions = questionRead.questions;
  }

  const answersByPlayer: RegistrationAnswer[][] = [];
  for (const player of v.players) {
    const leagueId = periodLeagues.get(player.periodLeagueId)!.league_id;
    const checked = checkAnswers(questionsForLeague(questions, leagueId), player.answers);
    if (!checked.ok) return serviceError('invalid', checked.error);
    answersByPlayer.push(checked.answers);
  }

  const { data, error } = await db.rpc('submit_registration', {
    p_period_id: period.id,
    p_idempotency_key: v.idempotencyKey,
    p_ip_hash: meta.ipHash,
    p_contact: {
      parentFirstName: v.parent.firstName,
      parentLastName: v.parent.lastName,
      parentEmail: v.parent.email,
      parentPhone: v.parent.phone,
      emergencyName: v.emergency.name,
      emergencyPhone: v.emergency.phone,
      waiverSha256: v.waiverSha256,
      questionsRevision: v.questionsRevision,
    },
    p_players: v.players.map((p, i) => ({
      periodLeagueId: p.periodLeagueId,
      firstName: p.firstName,
      lastName: p.lastName,
      dateOfBirth: p.dateOfBirth,
      gender: p.gender ?? null,
      answers: answersByPlayer[i],
    })),
  });
  if (error) return failure(error, { ...ctx, step: 'submit' });

  const result = data as {
    submissionId: string;
    duplicate: boolean;
    registrations: { id: string; periodLeagueId: string; waitlisted: boolean }[];
  };
  // The same key committed by a concurrent request: its stored rows, not this payload, are the answer.
  if (result.duplicate) return storedSubmissionResult(db, result.submissionId, ctx);

  const registrations = result.registrations.map((r, i): SubmittedRegistrationLine => {
    const pl = periodLeagues.get(r.periodLeagueId);
    const player = v.players[i];
    return {
      id: r.id,
      periodLeagueId: r.periodLeagueId,
      leagueName: (pl && leagueRead.leagues.get(pl.league_id)?.name) ?? '',
      playerName: player ? `${player.firstName} ${player.lastName}` : '',
      feeCents: pl?.fee_cents ?? null,
      paymentInstructions: pl?.payment_instructions ?? null,
      waitlisted: r.waitlisted,
    };
  });

  try {
    const orgRead = await db.from('organizations').select('name').eq('id', period.organization_id).maybeSingle();
    const organizationName = (orgRead.data as { name: string } | null)?.name ?? 'your league';
    await sendRegistrationConfirmation({
      to: v.parent.email,
      replyTo: period.contact_email,
      organizationName,
      seasonName: period.season_name,
      players: registrations.map(({ playerName, leagueName, feeCents, paymentInstructions, waitlisted }) => ({
        playerName,
        leagueName,
        feeCents,
        paymentInstructions,
        waitlisted,
      })),
    });
  } catch (err) {
    reportError('registration.email', err, { details: { ...ctx, submissionId: result.submissionId } });
  }

  return serviceOk({ submissionId: result.submissionId, duplicate: false, registrations });
}

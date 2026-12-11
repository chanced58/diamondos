import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import {
  Feature,
  REGISTRATION_MAX_QUESTIONS,
  registrationPeriodInputSchema,
  registrationQuestionInputSchema,
  type RegistrationQuestion,
} from '@baseball/shared';
import { loadOrganizationFeatures } from '@/lib/features/effective-features';
import { STALE_EDIT_MESSAGE } from '../player-development/messages';
import { requireOrganizationFeature } from '../plan-gate';
import { authorizeOrganizationAdmin } from '../organizations/authorize';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '../result';
import { registrationRpcFailure } from './errors';

/**
 * An organization's registration periods: when the form is open, which of the
 * organization's leagues it offers, the waiver and (on a plan with a custom
 * registration form) the extra questions. Organization admins and platform
 * admins only. See the rec-league registration spec.
 */

export const REGISTRATION_ERROR_AREA = 'registration.admin';
const CUSTOM_FORM_PHRASE = 'a custom registration form';

export interface RegistrationPeriodView {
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
  status: 'draft' | 'published' | 'archived';
  /** The database's exact timestamp text: send it back as `expectedUpdatedAt`. */
  updatedAt: string;
  leagues: { leagueId: string; name: string; isOffered: boolean; ageMin: number | null; ageMax: number | null }[];
  questions: RegistrationQuestion[];
}

export interface OrganizationRegistrationAdmin {
  organization: { id: string; name: string; slug: string; autoCreated: boolean };
  customFormAllowed: boolean;
  leagues: { id: string; name: string }[];
  periods: RegistrationPeriodView[];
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
  status: 'draft' | 'published' | 'archived';
  updated_at: string;
}

const PERIOD_COLUMNS =
  'id, organization_id, season_name, opens_at, closes_at, time_zone, age_as_of, intro_text, waiver_text, contact_email, contact_phone, status, updated_at';

const organizationInputSchema = z.object({ organizationId: z.string().uuid() });
const statusInputSchema = z.object({
  periodId: z.string().uuid(),
  status: z.enum(['draft', 'published', 'archived']),
  expectedUpdatedAt: z.string().min(1),
});
const questionsInputSchema = z.object({
  periodId: z.string().uuid(),
  questions: z.array(registrationQuestionInputSchema).max(REGISTRATION_MAX_QUESTIONS),
});

function dbFailure<T>(error: unknown, details: Record<string, unknown>): ServiceResult<T> {
  return registrationRpcFailure(REGISTRATION_ERROR_AREA, error as PostgrestError, details);
}

async function readPeriod(db: SupabaseClient, periodId: string) {
  const { data, error } = await db.from('registration_periods').select(PERIOD_COLUMNS).eq('id', periodId).maybeSingle();
  return { period: (data as PeriodRow | null) ?? null, error };
}

/** The organization's leagues as they are now: a league that moved away is not offered. */
async function readOrganizationLeagues(db: SupabaseClient, organizationId: string) {
  const { data, error } = await db
    .from('leagues')
    .select('id, name, registration_age_min, registration_age_max')
    .eq('organization_id', organizationId)
    .order('name');
  return {
    leagues: ((data ?? []) as { id: string; name: string; registration_age_min: number | null; registration_age_max: number | null }[]),
    error,
  };
}

export async function loadOrganizationRegistrationAdmin(
  db: SupabaseClient,
  actorUserId: string,
  input: unknown,
): Promise<ServiceResult<OrganizationRegistrationAdmin>> {
  const parsed = organizationInputSchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { organizationId } = parsed.data;
  const access = await authorizeOrganizationAdmin(db, actorUserId, organizationId, { allowPlatformAdmin: true });
  if (!access.ok) return access;

  const ctx = { organizationId, actorUserId };
  const [orgRead, leagueRead, periodRead, features] = await Promise.all([
    db.from('organizations').select('id, name, slug, auto_created').eq('id', organizationId).maybeSingle(),
    readOrganizationLeagues(db, organizationId),
    db.from('registration_periods').select(PERIOD_COLUMNS).eq('organization_id', organizationId).order('opens_at', { ascending: false }),
    loadOrganizationFeatures(db, organizationId),
  ]);
  if (orgRead.error) return dbFailure(orgRead.error, { ...ctx, step: 'organization' });
  if (leagueRead.error) return dbFailure(leagueRead.error, { ...ctx, step: 'leagues' });
  if (periodRead.error) return dbFailure(periodRead.error, { ...ctx, step: 'periods' });
  const org = orgRead.data as { id: string; name: string; slug: string; auto_created: boolean } | null;
  if (!org) return serviceError('not_found', 'Organization not found.');

  const periods = (periodRead.data ?? []) as PeriodRow[];
  const periodIds = periods.map((p) => p.id);
  const leagueById = new Map(leagueRead.leagues.map((l) => [l.id, l]));

  let periodLeagues: { period_id: string; league_id: string; is_offered: boolean; sort_order: number }[] = [];
  let questions: {
    id: string;
    period_id: string;
    league_ids: string[] | null;
    label: string;
    help_text: string | null;
    kind: RegistrationQuestion['kind'];
    options: string[];
    required: boolean;
    sort_order: number;
  }[] = [];
  if (periodIds.length > 0) {
    const [plRead, qRead] = await Promise.all([
      db.from('registration_period_leagues').select('period_id, league_id, is_offered, sort_order').in('period_id', periodIds),
      db
        .from('registration_questions')
        .select('id, period_id, league_ids, label, help_text, kind, options, required, sort_order')
        .in('period_id', periodIds)
        .order('sort_order'),
    ]);
    if (plRead.error) return dbFailure(plRead.error, { ...ctx, step: 'period-leagues' });
    if (qRead.error) return dbFailure(qRead.error, { ...ctx, step: 'questions' });
    periodLeagues = (plRead.data ?? []) as typeof periodLeagues;
    questions = (qRead.data ?? []) as typeof questions;
  }

  const views: RegistrationPeriodView[] = periods.map((p) => ({
    id: p.id,
    seasonName: p.season_name,
    opensAt: p.opens_at,
    closesAt: p.closes_at,
    timeZone: p.time_zone,
    ageAsOf: p.age_as_of,
    introText: p.intro_text,
    waiverText: p.waiver_text,
    contactEmail: p.contact_email,
    contactPhone: p.contact_phone,
    status: p.status,
    updatedAt: p.updated_at,
    leagues: periodLeagues
      .filter((pl) => pl.period_id === p.id && leagueById.has(pl.league_id))
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((pl) => {
        const league = leagueById.get(pl.league_id)!;
        return {
          leagueId: pl.league_id,
          name: league.name,
          isOffered: pl.is_offered,
          ageMin: league.registration_age_min,
          ageMax: league.registration_age_max,
        };
      }),
    questions: questions
      .filter((q) => q.period_id === p.id)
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
  }));

  return serviceOk({
    organization: { id: org.id, name: org.name, slug: org.slug, autoCreated: org.auto_created },
    customFormAllowed: features.has(Feature.CUSTOM_REGISTRATION_FORM),
    leagues: leagueRead.leagues.map((l) => ({ id: l.id, name: l.name })),
    periods: views,
  });
}

/**
 * Creates a period or edits one (with `periodId` and the `expectedUpdatedAt`
 * it was opened at). A period never deletes a league row, because a league
 * row holds families' registrations: a dropped league is set not offered.
 */
export async function saveRegistrationPeriod(
  db: SupabaseClient,
  actorUserId: string,
  input: unknown,
): Promise<ServiceResult<{ periodId: string }>> {
  const parsed = registrationPeriodInputSchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const v = parsed.data;
  const access = await authorizeOrganizationAdmin(db, actorUserId, v.organizationId, { allowPlatformAdmin: true });
  if (!access.ok) return access;
  const ctx = { organizationId: v.organizationId, periodId: v.periodId, actorUserId };

  const leagueIds = v.leagues.map((l) => l.leagueId);
  if (new Set(leagueIds).size !== leagueIds.length) return serviceError('invalid', 'List each league once.');

  const leagueRead = await readOrganizationLeagues(db, v.organizationId);
  if (leagueRead.error) return dbFailure(leagueRead.error, { ...ctx, step: 'leagues' });
  const ownLeagueIds = new Set(leagueRead.leagues.map((l) => l.id));
  if (leagueIds.some((id) => !ownLeagueIds.has(id))) {
    return serviceError('invalid', "A registration period can only offer this organization's leagues.");
  }

  const fields = {
    season_name: v.seasonName,
    opens_at: v.opensAt,
    closes_at: v.closesAt,
    time_zone: v.timeZone,
    age_as_of: v.ageAsOf,
    intro_text: v.introText,
    waiver_text: v.waiverText,
    contact_email: v.contactEmail,
    contact_phone: v.contactPhone ?? null,
  };

  let periodId: string;
  if (v.periodId) {
    const { period, error } = await readPeriod(db, v.periodId);
    if (error) return dbFailure(error, { ...ctx, step: 'read-period' });
    if (!period || period.organization_id !== v.organizationId) return serviceError('not_found', 'Registration period not found.');
    if (v.expectedUpdatedAt === undefined || period.updated_at !== v.expectedUpdatedAt) {
      return serviceError('conflict', STALE_EDIT_MESSAGE);
    }
    const { data, error: updateError } = await db
      .from('registration_periods')
      .update(fields)
      .eq('id', v.periodId)
      .eq('updated_at', v.expectedUpdatedAt)
      .select('id');
    if (updateError) return dbFailure(updateError, { ...ctx, step: 'update-period' });
    if (!data || (data as unknown[]).length === 0) return serviceError('conflict', STALE_EDIT_MESSAGE);
    periodId = v.periodId;
  } else {
    const { data, error } = await db
      .from('registration_periods')
      .insert({ ...fields, organization_id: v.organizationId, created_by: actorUserId })
      .select('id')
      .single();
    if (error) return dbFailure(error, { ...ctx, step: 'insert-period' });
    periodId = (data as { id: string }).id;
  }

  const leagueResult = await writePeriodLeagues(db, periodId, v.leagues, { ...ctx, periodId });
  if (!leagueResult.ok) return leagueResult;
  return serviceOk({ periodId });
}

async function writePeriodLeagues(
  db: SupabaseClient,
  periodId: string,
  leagues: { leagueId: string; isOffered: boolean }[],
  ctx: Record<string, unknown>,
): Promise<ServiceResult<true>> {
  const { data, error } = await db
    .from('registration_period_leagues')
    .select('id, league_id, is_offered, sort_order')
    .eq('period_id', periodId);
  if (error) return dbFailure(error, { ...ctx, step: 'read-period-leagues' });
  const existing = new Map(
    ((data ?? []) as { id: string; league_id: string; is_offered: boolean; sort_order: number }[]).map((r) => [r.league_id, r]),
  );

  const wanted = new Set(leagues.map((l) => l.leagueId));
  for (const [index, league] of leagues.entries()) {
    const row = existing.get(league.leagueId);
    if (!row) {
      const { error: insertError } = await db.from('registration_period_leagues').insert({
        period_id: periodId,
        league_id: league.leagueId,
        is_offered: league.isOffered,
        sort_order: index,
      });
      if (insertError) return dbFailure(insertError, { ...ctx, step: 'insert-period-league', leagueId: league.leagueId });
    } else if (row.is_offered !== league.isOffered || row.sort_order !== index) {
      const { error: updateError } = await db
        .from('registration_period_leagues')
        .update({ is_offered: league.isOffered, sort_order: index })
        .eq('id', row.id);
      if (updateError) return dbFailure(updateError, { ...ctx, step: 'update-period-league', leagueId: league.leagueId });
    }
  }
  for (const [leagueId, row] of existing) {
    if (wanted.has(leagueId) || !row.is_offered) continue;
    const { error: offError } = await db.from('registration_period_leagues').update({ is_offered: false }).eq('id', row.id);
    if (offError) return dbFailure(offError, { ...ctx, step: 'withdraw-period-league', leagueId });
  }
  return serviceOk(true);
}

/** Publishes, archives or returns a period to draft; one period is published per organization at a time. */
export async function setRegistrationPeriodStatus(
  db: SupabaseClient,
  actorUserId: string,
  input: unknown,
): Promise<ServiceResult<{ status: string }>> {
  const parsed = statusInputSchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { periodId, status, expectedUpdatedAt } = parsed.data;
  const ctx = { periodId, actorUserId, status };

  const { period, error } = await readPeriod(db, periodId);
  if (error) return dbFailure(error, { ...ctx, step: 'read-period' });
  if (!period) return serviceError('not_found', 'Registration period not found.');
  const access = await authorizeOrganizationAdmin(db, actorUserId, period.organization_id, { allowPlatformAdmin: true });
  if (!access.ok) return access.code === 'not_found' ? serviceError('not_found', 'Registration period not found.') : access;
  if (period.updated_at !== expectedUpdatedAt) return serviceError('conflict', STALE_EDIT_MESSAGE);

  const { data, error: updateError } = await db
    .from('registration_periods')
    .update({ status })
    .eq('id', periodId)
    .eq('updated_at', expectedUpdatedAt)
    .select('id');
  if (updateError) return dbFailure(updateError, { ...ctx, step: 'update-status' });
  if (!data || (data as unknown[]).length === 0) return serviceError('conflict', STALE_EDIT_MESSAGE);
  return serviceOk({ status });
}

/** Replaces a period's custom questions whole, in the order given. Needs the custom registration form feature. */
export async function saveRegistrationQuestions(
  db: SupabaseClient,
  actorUserId: string,
  input: unknown,
): Promise<ServiceResult<{ count: number }>> {
  const parsed = questionsInputSchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { periodId, questions } = parsed.data;
  const ctx = { periodId, actorUserId };

  const { period, error } = await readPeriod(db, periodId);
  if (error) return dbFailure(error, { ...ctx, step: 'read-period' });
  if (!period) return serviceError('not_found', 'Registration period not found.');
  const access = await authorizeOrganizationAdmin(db, actorUserId, period.organization_id, { allowPlatformAdmin: true });
  if (!access.ok) return access.code === 'not_found' ? serviceError('not_found', 'Registration period not found.') : access;

  const refusal = await requireOrganizationFeature(db, period.organization_id, Feature.CUSTOM_REGISTRATION_FORM, CUSTOM_FORM_PHRASE);
  if (refusal) return refusal;

  const ids = questions.map((q) => q.id).filter((id): id is string => Boolean(id));
  if (new Set(ids).size !== ids.length) return serviceError('invalid', 'Each question can appear only once.');

  const leagueRead = await readOrganizationLeagues(db, period.organization_id);
  if (leagueRead.error) return dbFailure(leagueRead.error, { ...ctx, step: 'leagues' });
  const ownLeagueIds = new Set(leagueRead.leagues.map((l) => l.id));
  const payload = questions.map((q) => ({ ...q, leagueIds: q.leagueIds && q.leagueIds.length > 0 ? q.leagueIds : null }));
  if (payload.some((q) => q.leagueIds?.some((id) => !ownLeagueIds.has(id)))) {
    return serviceError('invalid', "A question can only name this organization's leagues.");
  }

  const { error: rpcError } = await db.rpc('replace_registration_questions', {
    p_period_id: periodId,
    p_questions: payload.map((q) => ({
      ...(q.id ? { id: q.id } : {}),
      label: q.label,
      helpText: q.helpText,
      kind: q.kind,
      options: q.options,
      required: q.required,
      leagueIds: q.leagueIds,
    })),
  });
  if (rpcError) return dbFailure(rpcError, { ...ctx, step: 'replace-questions' });
  return serviceOk({ count: payload.length });
}

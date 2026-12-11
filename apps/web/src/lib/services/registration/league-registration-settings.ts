import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js';
import { leagueRegistrationSettingsSchema } from '@baseball/shared';
import { authorizeLeagueStaff } from '../league-admin/authorize';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '../result';
import { registrationRpcFailure } from './errors';

export const LEAGUE_REGISTRATION_ERROR_AREA = 'registration.league';

export interface LeagueRegistrationSettings {
  leagueId: string;
  periodId: string;
  ageMin: number | null;
  ageMax: number | null;
  feeCents: number | null;
  paymentInstructions: string | null;
  capacity: number | null;
  /** The period league row's exact timestamp text. */
  updatedAt: string;
}

const NOT_FOUND = 'This league is not part of that registration period.';

/**
 * A league admin's registration settings for one period: the league's age
 * range (on `leagues`) and its fee, payment instructions and capacity (on the
 * period's league row). League admins and platform admins; managers are refused.
 */
export async function saveLeagueRegistrationSettings(
  db: SupabaseClient,
  actorUserId: string,
  input: unknown,
): Promise<ServiceResult<LeagueRegistrationSettings>> {
  const parsed = leagueRegistrationSettingsSchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const v = parsed.data;
  const access = await authorizeLeagueStaff(db, actorUserId, v.leagueId, { requireAdmin: true, allowPlatformAdmin: true });
  if (!access.ok) return access;
  const ctx = { leagueId: v.leagueId, periodId: v.periodId, actorUserId };
  const failure = <T>(error: unknown, step: string): ServiceResult<T> =>
    registrationRpcFailure(LEAGUE_REGISTRATION_ERROR_AREA, error as PostgrestError, { ...ctx, step });

  const [leagueRead, periodRead, rowRead] = await Promise.all([
    db.from('leagues').select('organization_id').eq('id', v.leagueId).maybeSingle(),
    db.from('registration_periods').select('organization_id').eq('id', v.periodId).maybeSingle(),
    db.from('registration_period_leagues').select('id').eq('period_id', v.periodId).eq('league_id', v.leagueId).maybeSingle(),
  ]);
  if (leagueRead.error) return failure(leagueRead.error, 'read-league');
  if (periodRead.error) return failure(periodRead.error, 'read-period');
  if (rowRead.error) return failure(rowRead.error, 'read-period-league');
  const leagueOrg = (leagueRead.data as { organization_id: string | null } | null)?.organization_id;
  const periodOrg = (periodRead.data as { organization_id: string } | null)?.organization_id;
  const rowId = (rowRead.data as { id: string } | null)?.id;
  if (!rowId || !leagueOrg || leagueOrg !== periodOrg) return serviceError('not_found', NOT_FOUND);

  // Ages first: the database guard can refuse them, and nothing else is written then.
  const { error: ageError } = await db
    .from('leagues')
    .update({ registration_age_min: v.ageMin, registration_age_max: v.ageMax })
    .eq('id', v.leagueId);
  if (ageError) return failure(ageError, 'update-league-ages');

  const { data, error } = await db
    .from('registration_period_leagues')
    .update({
      fee_cents: v.feeCents,
      payment_instructions: v.paymentInstructions === '' ? null : v.paymentInstructions,
      capacity: v.capacity,
    })
    .eq('id', rowId)
    .select('updated_at');
  if (error) return failure(error, 'update-period-league');
  const updated = ((data ?? []) as { updated_at: string }[])[0];
  if (!updated) return serviceError('not_found', NOT_FOUND);

  return serviceOk({
    leagueId: v.leagueId,
    periodId: v.periodId,
    ageMin: v.ageMin,
    ageMax: v.ageMax,
    feeCents: v.feeCents,
    paymentInstructions: v.paymentInstructions === '' ? null : v.paymentInstructions,
    capacity: v.capacity,
    updatedAt: updated.updated_at,
  });
}

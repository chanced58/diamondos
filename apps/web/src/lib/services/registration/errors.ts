import type { PostgrestError } from '@supabase/supabase-js';
import { reportError } from '@/lib/errors/report-error';
import { QUESTIONS_CHANGED, WAIVER_CHANGED } from '@/lib/registration/registration-messages';
import { STALE_EDIT_MESSAGE } from '../player-development/messages';
import { serviceError, type ServiceResult } from '../result';
import { concurrentWriteRefusal } from '../write-conflict';

export const REGISTRATION_GENERIC_FAILURE = 'Something went wrong. Please try again.';
export const ANOTHER_PERIOD_OPEN = 'Another registration period is open. Close it first.';
const CHECK_THE_FORM = 'Check the form and try again.';
const CHOOSE_SUGGESTED = 'Choose one of the suggested players.';

const FIXED: Record<string, [Parameters<typeof serviceError>[0], string]> = {
  registration_closed: ['conflict', 'Registration is closed.'],
  registration_rate_limited: ['conflict', 'Too many registrations from this connection. Try again in an hour.'],
  registration_waiver_changed: ['conflict', WAIVER_CHANGED],
  registration_questions_changed: ['conflict', QUESTIONS_CHANGED],
  registration_changed: ['conflict', STALE_EDIT_MESSAGE],
  registration_not_pending: ['conflict', 'This registration was already decided.'],
  player_in_other_organization: ['conflict', 'This player belongs to a league outside this organization.'],
  player_in_progress_game: ['conflict', 'This player is in a game in progress. Try again after it ends.'],
  player_on_team_outside_organization: ['conflict', 'This player is on a team outside this organization.'],
  player_combined_away: [
    'conflict',
    'This player was combined into another player. Choose the player they were combined into.',
  ],
  registration_league_not_offered: ['conflict', "That league isn't taking registrations."],
  player_not_in_organization: ['invalid', CHOOSE_SUGGESTED],
  registration_match_guest: ['invalid', CHOOSE_SUGGESTED],
  registration_league_not_in_organization: ['invalid', "A registration period can only offer this organization's leagues."],
  registration_age_change_not_allowed: ['forbidden', "Only league admins change a league's registration ages."],
  registration_not_found: ['not_found', 'Registration not found.'],
  player_not_found: ['conflict', 'This registration changed. Reload and try again.'],
  registration_league_not_in_period: ['not_found', 'This league is not part of that registration period.'],
};

/**
 * Maps a failed registration database call to a `ServiceResult`: the known
 * HINTs to the user-facing answer, serialization failures to a retryable
 * conflict, anything else reported under `area` as `failed`.
 */
export function registrationRpcFailure(
  area: string,
  error: PostgrestError,
  context: Record<string, unknown>,
): ServiceResult<never> {
  const hint = error.hint ?? '';
  const fixed = FIXED[hint];
  if (fixed) return serviceError(fixed[0], fixed[1]);

  if (hint === 'invalid_registration_input' || hint === 'registration_question_limit') {
    const readable = error.code === 'P0001' || error.code === '22023';
    return serviceError('invalid', readable && error.message ? error.message : CHECK_THE_FORM);
  }
  if (error.code === '23505' && `${error.message ?? ''} ${error.details ?? ''}`.includes('registration_periods_one_published')) {
    return serviceError('conflict', ANOTHER_PERIOD_OPEN);
  }
  const concurrent = concurrentWriteRefusal<never>(error);
  if (concurrent) return concurrent;

  reportError(area, error, { details: context });
  return serviceError('failed', REGISTRATION_GENERIC_FAILURE);
}

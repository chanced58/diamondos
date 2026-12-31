'use client';

import type { JSX } from 'react';
import type { RegistrationPeriodView } from '@/lib/services/registration/registration-periods';
import {
  RegistrationPeriodEditor,
  type RegistrationLeagueOption,
  type RegistrationPeriodEditorActions,
} from '@/components/registration/RegistrationPeriodEditor';
import { RegistrationQuestionsEditor } from '@/components/registration/RegistrationQuestionsEditor';
import {
  saveRegistrationPeriodAction,
  saveRegistrationQuestionsAction,
  setRegistrationPeriodStatusAction,
} from './actions';

const periodActions: RegistrationPeriodEditorActions = {
  save: saveRegistrationPeriodAction,
  setStatus: setRegistrationPeriodStatusAction,
};

const CUSTOM_QUESTIONS_UPGRADE_NOTE = 'Custom questions are included on Pro and All-Star plans.';

/**
 * A registration period's editor and, on a plan with a custom registration
 * form, its questions; else the upgrade note. Shared by the organization
 * Registration page and League Admin → Registration for a one-league organization.
 */
export function RegistrationSetupClient({
  organizationId,
  leagues,
  period,
  customFormAllowed,
  periodHrefPrefix,
}: {
  organizationId: string;
  leagues: RegistrationLeagueOption[];
  period: RegistrationPeriodView | null;
  customFormAllowed: boolean;
  periodHrefPrefix: string;
}): JSX.Element {
  return (
    <div className="space-y-4">
      <RegistrationPeriodEditor
        key={`${organizationId}:${period?.id ?? 'new'}`}
        organizationId={organizationId}
        leagues={leagues}
        period={period}
        periodHrefPrefix={periodHrefPrefix}
        actions={periodActions}
      />
      {period && customFormAllowed ? (
        <RegistrationQuestionsEditor
          key={period.id}
          periodId={period.id}
          leagues={period.leagues.map((league) => ({ id: league.leagueId, name: league.name }))}
          questions={period.questions}
          onSave={saveRegistrationQuestionsAction}
        />
      ) : null}
      {customFormAllowed ? null : (
        <p className="rounded-lg border border-gray-200 bg-gray-50 px-4 py-3 text-sm text-gray-700">
          {CUSTOM_QUESTIONS_UPGRADE_NOTE}
        </p>
      )}
    </div>
  );
}

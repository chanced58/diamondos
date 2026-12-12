'use client';

import type { JSX } from 'react';
import type { LeagueRegistrationAdmin } from '@/lib/services/registration/registration-review';
import { LeagueRegistrationSettingsCard } from '@/components/registration/LeagueRegistrationSettingsCard';
import { QUESTION_KIND_LABEL } from '@/components/registration/RegistrationQuestionsEditor';
import { RegistrationQueue, type RegistrationQueueActions } from '@/components/registration/RegistrationQueue';
import {
  acceptRegistrationAction,
  deleteRegistrationAction,
  rejectRegistrationAction,
  saveLeagueRegistrationSettingsAction,
  setRegistrationPaidAction,
  withdrawRegistrationAction,
} from './actions';

const queueActions: RegistrationQueueActions = {
  accept: acceptRegistrationAction,
  reject: rejectRegistrationAction,
  withdraw: withdrawRegistrationAction,
  setPaid: setRegistrationPaidAction,
  remove: deleteRegistrationAction,
};

/** The questions asked of this league's players, read-only (the organization edits them). */
function QuestionsReadOnly({ questions }: { questions: LeagueRegistrationAdmin['questions'] }): JSX.Element {
  return (
    <section aria-labelledby="league-registration-questions-heading" className="space-y-2 rounded-lg border border-gray-200 bg-white p-4">
      <div>
        <h2 id="league-registration-questions-heading" className="text-lg font-bold text-gray-900">
          Questions
        </h2>
        <p className="text-sm text-gray-600">Asked of this league&apos;s players. The organization&apos;s admins edit them.</p>
      </div>
      <ol className="list-decimal space-y-1 pl-5 text-sm text-gray-800">
        {questions.map((question) => (
          <li key={question.id}>
            {question.label}
            <span className="text-gray-500">
              {' '}
              · {QUESTION_KIND_LABEL[question.kind]}
              {question.required ? ' · required' : ''}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** League Admin → Registration below the period editors: the league's settings, its questions and the queue. */
export function LeagueRegistrationClient({
  view,
  showQuestions,
}: {
  view: LeagueRegistrationAdmin;
  /** False when the question editor is already on the page. */
  showQuestions: boolean;
}): JSX.Element | null {
  if (!view.periodId) return null;
  return (
    <div className="space-y-4">
      {view.isAdmin && view.settings ? (
        <LeagueRegistrationSettingsCard
          key={view.settings.periodId}
          settings={view.settings}
          onSave={saveLeagueRegistrationSettingsAction}
        />
      ) : null}
      {showQuestions && view.questions.length > 0 ? <QuestionsReadOnly questions={view.questions} /> : null}
      <RegistrationQueue
        key={view.periodId}
        leagueId={view.league.id}
        periodId={view.periodId}
        rows={view.rows}
        readOnly={!view.isAdmin}
        actions={queueActions}
      />
    </div>
  );
}

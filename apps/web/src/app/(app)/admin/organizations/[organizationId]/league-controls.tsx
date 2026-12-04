'use client';
import type { JSX } from 'react';

import { useFormState, useFormStatus } from 'react-dom';
import { moveLeagueAction } from '../actions';

type LeagueOption = { id: string; name: string };

function SubmitButton({ label, pendingLabel, className }: { label: string; pendingLabel: string; className: string }): JSX.Element {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className={`${className} disabled:opacity-50`}>
      {pending ? pendingLabel : label}
    </button>
  );
}

function ErrorMessage({ error }: { error?: string }): JSX.Element | null {
  if (!error) return null;
  return (
    <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2 mt-2">{error}</p>
  );
}

export function AddExistingLeagueForm({
  organizationId,
  leagues,
}: {
  organizationId: string;
  leagues: LeagueOption[];
}): JSX.Element {
  const [state, formAction] = useFormState(moveLeagueAction, null);

  if (leagues.length === 0) {
    return <p className="text-sm text-gray-400">No leagues in other organizations.</p>;
  }

  return (
    <form action={formAction}>
      <input type="hidden" name="organizationId" value={organizationId} />
      <div className="flex items-center gap-3">
        <select
          name="leagueId"
          aria-label="League to add"
          required
          defaultValue=""
          className="flex-1 border border-gray-300 rounded-lg px-3 py-2.5 text-gray-900 focus:outline-none focus:ring-2 focus:ring-brand-500"
        >
          <option value="" disabled>
            Choose a league
          </option>
          {leagues.map((league) => (
            <option key={league.id} value={league.id}>
              {league.name}
            </option>
          ))}
        </select>
        <SubmitButton
          label="Add existing league"
          pendingLabel="Adding..."
          className="bg-brand-700 text-white text-sm font-semibold px-4 py-2.5 rounded-lg hover:bg-brand-800 transition-colors"
        />
      </div>
      <ErrorMessage error={state?.error} />
    </form>
  );
}

const OWN_ORGANIZATION = '';

export function MoveLeagueForm({
  leagueId,
  leagueName,
  currentOrganizationId,
  organizations,
}: {
  leagueId: string;
  leagueName: string;
  currentOrganizationId: string;
  organizations: Array<{ id: string; name: string }>;
}): JSX.Element {
  const [state, formAction] = useFormState(moveLeagueAction, null);

  return (
    <form
      action={formAction}
      onSubmit={(event) => {
        if (!window.confirm(`Move ${leagueName}?`)) event.preventDefault();
      }}
    >
      <input type="hidden" name="leagueId" value={leagueId} />
      <input type="hidden" name="currentOrganizationId" value={currentOrganizationId} />
      <div className="flex items-center gap-2">
        <select
          name="organizationId"
          aria-label={`Move ${leagueName} to`}
          defaultValue={OWN_ORGANIZATION}
          className="border border-gray-300 rounded-lg px-2 py-1.5 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-brand-500"
        >
          <option value={OWN_ORGANIZATION}>Its own new organization</option>
          {organizations.map((organization) => (
            <option key={organization.id} value={organization.id}>
              {organization.name}
            </option>
          ))}
        </select>
        <SubmitButton label="Move" pendingLabel="Moving..." className="text-xs text-brand-700 hover:underline" />
      </div>
      <ErrorMessage error={state?.error} />
    </form>
  );
}

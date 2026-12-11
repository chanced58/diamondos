'use client';

import { Fragment, useCallback, useMemo, useState, type JSX } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { formatDate } from '@baseball/shared';
import type { RegistrationRow } from '@/lib/services/registration/registration-review';
import {
  ALL_REGISTRATIONS,
  filterRegistrations,
  registrationExportHref,
  type RegistrationFilters,
} from '@/lib/registration/registration-filters';
import { REGISTRATION_STATUS_LABEL } from '@/lib/registration/registration-labels';
import { RegistrationDrawer } from './RegistrationDrawer';

/** The league page's server actions; each answers an error message or null. */
export interface RegistrationQueueActions {
  accept: (input: { registrationId: string; expectedUpdatedAt: string; playerId: string | null }) => Promise<string | null>;
  reject: (input: { registrationId: string; expectedUpdatedAt: string; note?: string }) => Promise<string | null>;
  withdraw: (input: { registrationId: string; expectedUpdatedAt: string; note?: string }) => Promise<string | null>;
  setPaid: (input: { registrationId: string; paid: boolean; expectedUpdatedAt: string }) => Promise<string | null>;
  remove: (registrationId: string) => Promise<string | null>;
}

type Candidate = RegistrationRow['candidates'][number];
type Panel = { kind: 'accept' | 'reject' | 'withdraw' | 'delete'; rowId: string } | null;

const NEW_PLAYER = 'new';
const GENERIC_FAILURE = 'Something went wrong. Please try again.';
const NOTE_MAX = 500;

const STATUS_CLASS: Record<RegistrationRow['status'], string> = {
  pending: 'bg-amber-100 text-amber-800',
  accepted: 'bg-green-100 text-green-800',
  rejected: 'bg-red-100 text-red-700',
  withdrawn: 'bg-gray-100 text-gray-600',
};

const fullName = (row: { firstName: string; lastName: string }): string => `${row.firstName} ${row.lastName}`;

function candidateLabel(candidate: Candidate): string {
  const league = candidate.leagueName ? `, ${candidate.leagueName}` : '';
  const team = candidate.teamName ? ` (${candidate.teamName})` : '';
  return `${candidate.name}${league}${team}`;
}

function candidateBasis(candidate: Candidate): string {
  return candidate.dateOfBirth === null ? 'same name, no birthdate on file' : 'same birthdate';
}

function Badge({ className, children }: { className: string; children: string }): JSX.Element {
  return <span className={`ml-1 inline-block rounded px-1.5 py-0.5 text-xs font-medium ${className}`}>{children}</span>;
}

function FilterSelect<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}): JSX.Element {
  return (
    <label className="flex flex-col text-xs font-medium text-gray-600">
      {label}
      <select
        value={value}
        onChange={(event) => onChange(event.target.value as T)}
        className="mt-1 rounded-lg border border-gray-300 bg-white px-2 py-1 text-sm text-gray-900"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

const buttonClass = 'rounded-lg border border-gray-300 px-2 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50';
const primaryClass = 'rounded-lg bg-brand-700 px-3 py-1 text-xs font-medium text-white hover:bg-brand-800 disabled:opacity-50';
const dangerClass = 'rounded-lg bg-red-600 px-3 py-1 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-50';

/**
 * The league's registrations for one period: filters, the paid toggle, accept
 * (choosing a returning player or a new one), reject, withdraw and delete, the
 * CSV export and each registration's detail drawer. Managers read only.
 */
export function RegistrationQueue({
  leagueId,
  periodId,
  rows,
  readOnly,
  actions,
}: {
  leagueId: string;
  periodId: string;
  rows: RegistrationRow[];
  readOnly: boolean;
  actions: RegistrationQueueActions;
}): JSX.Element {
  const router = useRouter();
  const [filters, setFilters] = useState<RegistrationFilters>(ALL_REGISTRATIONS);
  const [panel, setPanel] = useState<Panel>(null);
  const [choice, setChoice] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [drawerId, setDrawerId] = useState<string | null>(null);
  // Keyed by id and updated_at, so fresh data from the server replaces it.
  const [paidShown, setPaidShown] = useState<Record<string, boolean>>({});

  const shown = useMemo(() => filterRegistrations(rows, filters), [rows, filters]);
  const drawerRow = rows.find((row) => row.id === drawerId) ?? null;
  const closeDrawer = useCallback(() => setDrawerId(null), []);

  function openPanel(kind: NonNullable<Panel>['kind'], rowId: string): void {
    setPanel({ kind, rowId });
    setChoice(null);
    setNote('');
    setError(null);
  }

  /** Runs a review action; a completed decision closes the open panel, a payment change leaves it (and its note) open. */
  async function run(action: () => Promise<string | null>, { closePanel = true } = {}): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      const message = await action();
      if (message) {
        setError(message);
        return false;
      }
      if (closePanel) setPanel(null);
      router.refresh();
      return true;
    } catch (err) {
      console.error('[registration] review action failed:', err);
      setError(GENERIC_FAILURE);
      return false;
    } finally {
      setBusy(false);
    }
  }

  function accept(row: RegistrationRow, playerId: string | null): void {
    void run(() => actions.accept({ registrationId: row.id, expectedUpdatedAt: row.updatedAt, playerId }));
  }

  function startAccept(row: RegistrationRow): void {
    if (row.candidates.length === 0) {
      setPanel(null);
      accept(row, null);
      return;
    }
    openPanel('accept', row.id);
  }

  function decide(row: RegistrationRow, kind: 'reject' | 'withdraw'): void {
    const trimmed = note.trim();
    const input = {
      registrationId: row.id,
      expectedUpdatedAt: row.updatedAt,
      ...(trimmed ? { note: trimmed } : {}),
    };
    void run(() => (kind === 'reject' ? actions.reject(input) : actions.withdraw(input)));
  }

  async function togglePaid(row: RegistrationRow, paid: boolean): Promise<void> {
    const key = `${row.id}:${row.updatedAt}`;
    setPaidShown((current) => ({ ...current, [key]: paid }));
    const ok = await run(() => actions.setPaid({ registrationId: row.id, paid, expectedUpdatedAt: row.updatedAt }), {
      closePanel: false,
    });
    if (!ok) {
      setPaidShown((current) => {
        const next = { ...current };
        delete next[key];
        return next;
      });
    }
  }

  function renderPanel(row: RegistrationRow): JSX.Element | null {
    if (!panel || panel.rowId !== row.id) return null;
    const name = fullName(row);
    if (panel.kind === 'accept') {
      const chosen = row.candidates.find((c) => c.playerId === choice) ?? null;
      return (
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium text-gray-900">Returning player? Choose who {name} is.</legend>
          {row.candidates.map((candidate) => (
            <label key={candidate.playerId} className="flex items-center gap-2 text-sm text-gray-800">
              <input
                type="radio"
                name={`match-${row.id}`}
                value={candidate.playerId}
                checked={choice === candidate.playerId}
                onChange={() => setChoice(candidate.playerId)}
              />
              <span>
                {candidateLabel(candidate)}
                <span className="text-gray-500"> · {candidateBasis(candidate)}</span>
              </span>
            </label>
          ))}
          <label className="flex items-center gap-2 text-sm text-gray-800">
            <input
              type="radio"
              name={`match-${row.id}`}
              value={NEW_PLAYER}
              checked={choice === NEW_PLAYER}
              onChange={() => setChoice(NEW_PLAYER)}
            />
            <span>New player</span>
          </label>
          {chosen?.teamName ? (
            <p className="text-sm text-amber-800">Accepting ends their spot on {chosen.teamName}.</p>
          ) : null}
          <div className="flex gap-2">
            <button
              type="button"
              className={primaryClass}
              disabled={busy || choice === null}
              onClick={() => accept(row, choice === NEW_PLAYER ? null : choice)}
            >
              Confirm accept
            </button>
            <button type="button" className={buttonClass} disabled={busy} onClick={() => setPanel(null)}>
              Cancel
            </button>
          </div>
        </fieldset>
      );
    }
    if (panel.kind === 'delete') {
      return (
        <div role="alertdialog" aria-label={`Delete ${name}`} className="space-y-2">
          <p className="text-sm text-gray-900">{`Delete ${name}'s registration? This can't be undone.`}</p>
          <div className="flex gap-2">
            <button
              type="button"
              className={dangerClass}
              disabled={busy}
              onClick={() => void run(() => actions.remove(row.id))}
            >
              Delete
            </button>
            <button type="button" className={buttonClass} disabled={busy} onClick={() => setPanel(null)}>
              Cancel
            </button>
          </div>
        </div>
      );
    }
    const kind = panel.kind;
    const verb = kind === 'reject' ? 'reject' : 'withdraw';
    return (
      <div className="space-y-2">
        <label className="flex flex-col text-sm text-gray-800">
          Note (optional)
          <textarea
            value={note}
            maxLength={NOTE_MAX}
            rows={2}
            onChange={(event) => setNote(event.target.value)}
            className="mt-1 rounded-lg border border-gray-300 bg-white px-2 py-1 text-sm text-gray-900"
          />
        </label>
        <div className="flex gap-2">
          <button type="button" className={kind === 'reject' ? dangerClass : primaryClass} disabled={busy} onClick={() => decide(row, kind)}>
            Confirm {verb}
          </button>
          <button type="button" className={buttonClass} disabled={busy} onClick={() => setPanel(null)}>
            Cancel
          </button>
        </div>
      </div>
    );
  }

  function renderActions(row: RegistrationRow): JSX.Element | null {
    if (readOnly) return null;
    const name = fullName(row);
    if (row.status === 'pending') {
      return (
        <div className="flex flex-wrap gap-1">
          <button type="button" aria-label={`Accept ${name}`} className={primaryClass} disabled={busy} onClick={() => startAccept(row)}>
            Accept
          </button>
          <button type="button" aria-label={`Reject ${name}`} className={buttonClass} disabled={busy} onClick={() => openPanel('reject', row.id)}>
            Reject
          </button>
          <button type="button" aria-label={`Withdraw ${name}`} className={buttonClass} disabled={busy} onClick={() => openPanel('withdraw', row.id)}>
            Withdraw
          </button>
        </div>
      );
    }
    if (row.status === 'rejected' || row.status === 'withdrawn') {
      return (
        <button type="button" aria-label={`Delete ${name}`} className={buttonClass} disabled={busy} onClick={() => openPanel('delete', row.id)}>
          Delete
        </button>
      );
    }
    return null;
  }

  function renderMatch(row: RegistrationRow): JSX.Element | string {
    if (row.status === 'accepted' && row.playerId) {
      return (
        <Link
          href={`/league/admin/players/${row.playerId}?leagueId=${encodeURIComponent(leagueId)}`}
          className="text-brand-700 hover:underline"
        >
          View player
        </Link>
      );
    }
    if (row.status !== 'pending' || row.candidates.length === 0) return '—';
    const first = row.candidates[0];
    const more = row.candidates.length - 1;
    return `Returning player? ${candidateLabel(first)}${more > 0 ? ` +${more} more` : ''}`;
  }

  function renderPaid(row: RegistrationRow): JSX.Element | string {
    if (row.status === 'rejected') return '—';
    const checked = paidShown[`${row.id}:${row.updatedAt}`] ?? row.paid;
    if (readOnly) return checked ? 'Paid' : 'Unpaid';
    return (
      <input
        type="checkbox"
        aria-label={`Paid: ${fullName(row)}`}
        checked={checked}
        disabled={busy}
        onChange={(event) => void togglePaid(row, event.target.checked)}
      />
    );
  }

  return (
    <section aria-labelledby="registration-queue-heading" className="space-y-3 rounded-lg border border-gray-200 bg-white p-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="registration-queue-heading" className="text-lg font-bold text-gray-900">
            Registrations
          </h2>
          <p className="text-sm text-gray-600">
            {readOnly ? 'League admins accept, reject and mark payment.' : 'Nothing reaches League Players until you accept it.'}
          </p>
        </div>
        <a href={registrationExportHref(leagueId, periodId, filters)} className="text-sm font-medium text-brand-700 hover:underline">
          Export CSV
        </a>
      </div>

      <div className="flex flex-wrap gap-3">
        <FilterSelect
          label="Status"
          value={filters.status}
          onChange={(status) => setFilters((f) => ({ ...f, status }))}
          options={[
            { value: 'all', label: 'All statuses' },
            { value: 'pending', label: 'Pending' },
            { value: 'accepted', label: 'Accepted' },
            { value: 'rejected', label: 'Rejected' },
            { value: 'withdrawn', label: 'Withdrawn' },
          ]}
        />
        <FilterSelect
          label="Payment"
          value={filters.paid}
          onChange={(paid) => setFilters((f) => ({ ...f, paid }))}
          options={[
            { value: 'all', label: 'Paid and unpaid' },
            { value: 'paid', label: 'Paid' },
            { value: 'unpaid', label: 'Unpaid' },
          ]}
        />
        <FilterSelect
          label="Waitlisted"
          value={filters.waitlisted}
          onChange={(waitlisted) => setFilters((f) => ({ ...f, waitlisted }))}
          options={[
            { value: 'all', label: 'Everyone' },
            { value: 'waitlisted', label: 'Waitlisted only' },
            { value: 'not_waitlisted', label: 'Not waitlisted' },
          ]}
        />
      </div>

      {error ? (
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </p>
      ) : null}

      {shown.length === 0 ? (
        <p className="text-sm text-gray-500">
          {rows.length === 0 ? 'No registrations yet.' : 'No registrations match these filters.'}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="min-w-full text-left text-sm">
            <thead className="border-b border-gray-200 text-xs uppercase text-gray-500">
              <tr>
                <th className="px-2 py-2">Player</th>
                <th className="px-2 py-2">Age</th>
                <th className="px-2 py-2">Parent</th>
                <th className="px-2 py-2">Email</th>
                <th className="px-2 py-2">Phone</th>
                <th className="px-2 py-2">Submitted</th>
                <th className="px-2 py-2">Paid</th>
                <th className="px-2 py-2">Status</th>
                <th className="px-2 py-2">Match</th>
                {readOnly ? null : <th className="px-2 py-2">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {shown.map((row) => {
                const panelContent = renderPanel(row);
                return (
                  <Fragment key={row.id}>
                    <tr className="align-top">
                      <td className="px-2 py-2">
                        <button
                          type="button"
                          onClick={() => setDrawerId(row.id)}
                          className="font-medium text-brand-700 hover:underline"
                        >
                          {fullName(row)}
                        </button>
                        {row.possibleDuplicate ? <Badge className="bg-amber-100 text-amber-800">Possible duplicate</Badge> : null}
                        {row.waitlisted ? <Badge className="bg-gray-100 text-gray-700">Waitlist</Badge> : null}
                      </td>
                      <td className="px-2 py-2 text-gray-700">{row.age}</td>
                      <td className="px-2 py-2 text-gray-700">{`${row.parent.firstName} ${row.parent.lastName}`}</td>
                      <td className="px-2 py-2 text-gray-700">{row.parent.email}</td>
                      <td className="px-2 py-2 text-gray-700">{row.parent.phone}</td>
                      <td className="px-2 py-2 text-gray-700" suppressHydrationWarning>
                        {formatDate(row.submittedAt)}
                      </td>
                      <td className="px-2 py-2 text-gray-700">{renderPaid(row)}</td>
                      <td className="px-2 py-2">
                        <span className={`rounded px-1.5 py-0.5 text-xs font-medium ${STATUS_CLASS[row.status]}`}>
                          {REGISTRATION_STATUS_LABEL[row.status]}
                        </span>
                      </td>
                      <td className="px-2 py-2 text-gray-700">{renderMatch(row)}</td>
                      {readOnly ? null : <td className="px-2 py-2">{renderActions(row)}</td>}
                    </tr>
                    {panelContent ? (
                      <tr>
                        <td colSpan={readOnly ? 9 : 10} className="bg-gray-50 px-2 py-3">
                          {panelContent}
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {drawerRow ? <RegistrationDrawer row={drawerRow} onClose={closeDrawer} /> : null}
    </section>
  );
}

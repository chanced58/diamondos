'use client';

import { useEffect, type JSX, type ReactNode } from 'react';
import { formatDate, type RegistrationAnswer } from '@baseball/shared';
import type { RegistrationRow } from '@/lib/services/registration/registration-review';
import { REGISTRATION_STATUS_LABEL } from '@/lib/registration/registration-labels';

function answerText(value: RegistrationAnswer['value']): string {
  if (Array.isArray(value)) return value.length > 0 ? value.join(', ') : '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return value.trim() === '' ? '—' : value;
}

function paidText(row: RegistrationRow): string {
  if (!row.paid) return 'No';
  const by = row.paidMarkedByName ? ` by ${row.paidMarkedByName}` : '';
  const when = row.paidMarkedAt ? ` on ${formatDate(row.paidMarkedAt)}` : '';
  return by || when ? `Yes, marked${by}${when}` : 'Yes';
}

function Detail({ label, children }: { label: string; children: ReactNode }): JSX.Element {
  return (
    <div className="grid grid-cols-3 gap-2 py-1 text-sm">
      <dt className="text-gray-500">{label}</dt>
      <dd className="col-span-2 break-words text-gray-900">{children}</dd>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }): JSX.Element {
  return (
    <section className="space-y-1">
      <h3 className="text-sm font-semibold text-gray-900">{title}</h3>
      <dl className="divide-y divide-gray-100">{children}</dl>
    </section>
  );
}

/** One registration's full detail for league staff: the child, both contacts and every answer. */
export function RegistrationDrawer({ row, onClose }: { row: RegistrationRow; onClose: () => void }): JSX.Element {
  const name = `${row.firstName} ${row.lastName}`;

  useEffect(() => {
    function onKey(event: KeyboardEvent): void {
      if (event.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/40" onClick={onClose}>
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={`Registration: ${name}`}
        className="h-full w-full max-w-md space-y-5 overflow-y-auto bg-white p-5 shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-gray-900">{name}</h2>
            <p className="text-sm text-gray-500">
              {REGISTRATION_STATUS_LABEL[row.status]} · submitted {formatDate(row.submittedAt)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-gray-300 px-3 py-1 text-sm text-gray-700 hover:bg-gray-50"
          >
            Close
          </button>
        </div>

        <Section title="Player">
          <Detail label="Birthdate">{row.dateOfBirth}</Detail>
          <Detail label="Age">{row.age}</Detail>
          {row.gender ? <Detail label="Gender">{row.gender === 'female' ? 'Female' : 'Male'}</Detail> : null}
          <Detail label="Paid">{paidText(row)}</Detail>
          {row.waitlisted ? <Detail label="Waitlist">On the waitlist</Detail> : null}
          {row.adminNote ? <Detail label="Note">{row.adminNote}</Detail> : null}
        </Section>

        <Section title="Parent or guardian">
          <Detail label="Name">{`${row.parent.firstName} ${row.parent.lastName}`}</Detail>
          <Detail label="Email">
            <a href={`mailto:${row.parent.email}`} className="text-brand-700 hover:underline">
              {row.parent.email}
            </a>
          </Detail>
          <Detail label="Phone">{row.parent.phone}</Detail>
        </Section>

        <Section title="Emergency contact">
          <Detail label="Name">{row.emergency.name}</Detail>
          <Detail label="Phone">{row.emergency.phone}</Detail>
        </Section>

        {row.answers.length > 0 ? (
          <Section title="Answers">
            {row.answers.map((answer) => (
              <Detail key={answer.questionId} label={answer.label}>
                {answerText(answer.value)}
              </Detail>
            ))}
          </Section>
        ) : null}
      </aside>
    </div>
  );
}

'use client';

import { useEffect, useRef, useState } from 'react';
import { TERMS_VERSION } from '@baseball/shared/src/terms';
import type { ReminderResult } from '@/lib/services/platform-admin/terms-reminders';
import { emailTermsReminder } from './actions';

type Recipient = { id: string; email: string };
const outcomes: Record<ReminderResult, string> = {
  queued: 'Email queued',
  accepted: 'Already accepted',
  changed: 'Account changed. Refresh the list.',
  unavailable: 'Sending unavailable',
  failed: 'Failed. Select to retry.',
};

export function ReminderList({ recipients, configured }: { recipients: Recipient[]; configured: boolean }) {
  const [selected, setSelected] = useState<string[]>([]);
  const [results, setResults] = useState<Record<string, ReminderResult>>({});
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);
  const running = useRef(false);
  useEffect(() => () => { running.current = false; }, []);
  const available = recipients.filter(({ id }) => !results[id] || results[id] === 'failed');
  const chosen = available.filter(({ id }) => selected.includes(id));

  async function send() {
    if (!confirming || running.current || !configured) return;
    running.current = true;
    setSending(true);
    // Check each account just before sending. Stop on navigation or lost admin access.
    for (const [index, account] of chosen.entries()) {
      if (index) await new Promise((resolve) => setTimeout(resolve, 600));
      if (!running.current) return;
      const result = await emailTermsReminder({ ...account, version: TERMS_VERSION }).catch(() => 'failed' as const);
      if (!running.current) return;
      setResults((current) => ({ ...current, [account.id]: result }));
      if (result === 'unavailable') break;
    }
    running.current = false;
    setSelected([]);
    setConfirming(false);
    setSending(false);
  }

  if (!recipients.length) return <p>No pending reminders on this page.</p>;
  const locked = confirming || sending || !configured;
  return (
    <section className="space-y-3" aria-label="Pending accounts">
      {!configured && <p role="alert">Email delivery is not configured. No reminders can be sent.</p>}
      <label className="flex items-center gap-3 text-sm font-semibold">
        <input type="checkbox" checked={!!chosen.length && chosen.length === available.length}
          disabled={locked || !available.length}
          onChange={(event) => setSelected(event.target.checked ? available.map(({ id }) => id) : [])} />
        Select all eligible accounts on this page
      </label>
      <div className="divide-y rounded-xl border" aria-live="polite">
        {recipients.map(({ id, email }) => (
          <label key={id} className="flex flex-wrap items-center gap-3 px-4 py-3">
            <input type="checkbox" checked={selected.includes(id)} disabled={locked || (!!results[id] && results[id] !== 'failed')}
              onChange={(event) => setSelected(event.target.checked ? [...selected, id] : selected.filter((item) => item !== id))} />
            <span className="min-w-0 flex-1 break-all">{email}</span>
            {results[id] && <span className="text-sm font-medium">{outcomes[results[id]]}</span>}
          </label>
        ))}
      </div>
      {confirming ? (
        <div className="rounded-xl border p-4">
          <p role="status">{sending ? 'Sending reminders… Keep this page open.' :
            `Send a separate reminder to each of the ${chosen.length} selected accounts? We’ll skip anyone who already accepted.`}</p>
          <div className="mt-3 flex gap-4">
            <button className="btn btn-turf" disabled={sending} onClick={() => void send()}>Confirm and send</button>
            <button className="underline" disabled={sending} onClick={() => setConfirming(false)}>Cancel</button>
          </div>
        </div>
      ) : (
        <button className="btn btn-turf" disabled={!configured || !chosen.length} onClick={() => setConfirming(true)}>
          Review selection ({chosen.length})
        </button>
      )}
    </section>
  );
}

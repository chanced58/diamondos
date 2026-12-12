'use client';

import { useState, type FormEvent, type JSX } from 'react';
import { useRouter } from 'next/navigation';
import type { LeagueRegistrationSettingsInput } from '@baseball/shared';
import type { LeagueRegistrationSettings } from '@/lib/services/registration/league-registration-settings';

const GENERIC_FAILURE = 'Something went wrong. Please try again.';
const AGE_MIN = 3;
const AGE_MAX = 99;
const FEE_MAX_CENTS = 100000;
const CAPACITY_MAX = 2000;
const INSTRUCTIONS_MAX = 1000;

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

function wholeNumber(text: string, min: number, max: number, error: string): Parsed<number | null> {
  const trimmed = text.trim();
  if (trimmed === '') return { ok: true, value: null };
  if (!/^\d+$/.test(trimmed)) return { ok: false, error };
  const value = Number(trimmed);
  return value >= min && value <= max ? { ok: true, value } : { ok: false, error };
}

/** "75" or "75.50" dollars to cents; blank is no fee. */
export function parseFeeCents(text: string): Parsed<number | null> {
  const trimmed = text.trim().replace(/^\$/, '');
  if (trimmed === '') return { ok: true, value: null };
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return { ok: false, error: 'Enter the fee in dollars, like 75 or 75.50.' };
  const cents = Math.round(Number(trimmed) * 100);
  return cents <= FEE_MAX_CENTS ? { ok: true, value: cents } : { ok: false, error: 'The fee can be at most $1,000.' };
}

function feeText(cents: number | null): string {
  if (cents === null) return '';
  return cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2);
}

const inputClass = 'mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900';

/**
 * A league admin's part of a registration period: the league's age range
 * (kept on the league for every period), and this period's fee, payment
 * instructions and capacity.
 */
export function LeagueRegistrationSettingsCard({
  settings,
  onSave,
}: {
  settings: LeagueRegistrationSettings;
  onSave: (input: LeagueRegistrationSettingsInput) => Promise<string | null>;
}): JSX.Element {
  const router = useRouter();
  const [ageMin, setAgeMin] = useState(settings.ageMin?.toString() ?? '');
  const [ageMax, setAgeMax] = useState(settings.ageMax?.toString() ?? '');
  const [fee, setFee] = useState(feeText(settings.feeCents));
  const [instructions, setInstructions] = useState(settings.paymentInstructions ?? '');
  const [capacity, setCapacity] = useState(settings.capacity?.toString() ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    setSaved(false);
    const ageError = `Ages are whole years from ${AGE_MIN} to ${AGE_MAX}.`;
    const min = wholeNumber(ageMin, AGE_MIN, AGE_MAX, ageError);
    const max = wholeNumber(ageMax, AGE_MIN, AGE_MAX, ageError);
    const feeCents = parseFeeCents(fee);
    const cap = wholeNumber(capacity, 1, CAPACITY_MAX, `Capacity is a whole number from 1 to ${CAPACITY_MAX}.`);
    if (!min.ok || !max.ok || !feeCents.ok || !cap.ok) {
      const failed = [min, max, feeCents, cap].find((parsed) => !parsed.ok);
      setError(failed && !failed.ok ? failed.error : GENERIC_FAILURE);
      return;
    }
    if (min.value !== null && max.value !== null && min.value > max.value) {
      setError('Minimum age can’t be above maximum age.');
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const message = await onSave({
        leagueId: settings.leagueId,
        periodId: settings.periodId,
        ageMin: min.value,
        ageMax: max.value,
        feeCents: feeCents.value,
        paymentInstructions: instructions.trim() === '' ? null : instructions.trim(),
        capacity: cap.value,
        // The row as this form opened it: a save by someone else since answers the stale-edit message.
        expectedUpdatedAt: settings.updatedAt,
      });
      if (message) {
        setError(message);
        return;
      }
      setSaved(true);
      router.refresh();
    } catch (err) {
      console.error('[registration] league settings save failed:', err);
      setError(GENERIC_FAILURE);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="league-registration-settings-heading" className="space-y-3 rounded-lg border border-gray-200 bg-white p-4">
      <div>
        <h2 id="league-registration-settings-heading" className="text-lg font-bold text-gray-900">
          League settings
        </h2>
        <p className="text-sm text-gray-600">
          Families see this league only when a child&apos;s age fits. Leave an age blank for no limit.
        </p>
      </div>
      <form onSubmit={(event) => void submit(event)} className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm font-medium text-gray-700">
          Youngest age
          <input type="number" min={AGE_MIN} max={AGE_MAX} value={ageMin} onChange={(e) => setAgeMin(e.target.value)} className={inputClass} />
        </label>
        <label className="text-sm font-medium text-gray-700">
          Oldest age
          <input type="number" min={AGE_MIN} max={AGE_MAX} value={ageMax} onChange={(e) => setAgeMax(e.target.value)} className={inputClass} />
        </label>
        <label className="text-sm font-medium text-gray-700">
          Fee (dollars)
          <input type="text" inputMode="decimal" placeholder="No fee" value={fee} onChange={(e) => setFee(e.target.value)} className={inputClass} />
        </label>
        <label className="text-sm font-medium text-gray-700">
          Capacity
          <input
            type="number"
            min={1}
            max={CAPACITY_MAX}
            placeholder="No limit"
            value={capacity}
            onChange={(e) => setCapacity(e.target.value)}
            className={inputClass}
          />
          <span className="mt-1 block text-xs font-normal text-gray-500">Registrations past it join the waitlist.</span>
        </label>
        <label className="text-sm font-medium text-gray-700 sm:col-span-2">
          Payment instructions
          <textarea
            rows={3}
            maxLength={INSTRUCTIONS_MAX}
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
            className={inputClass}
          />
          <span className="mt-1 block text-xs font-normal text-gray-500">
            Shown with the fee on the form and the confirmation. Payment isn&apos;t collected online.
          </span>
        </label>
        {error ? (
          <p role="alert" className="text-sm text-red-700 sm:col-span-2">
            {error}
          </p>
        ) : null}
        {saved ? <p className="text-sm text-green-700 sm:col-span-2">Saved.</p> : null}
        <div className="sm:col-span-2">
          <button
            type="submit"
            disabled={busy}
            className="rounded-lg bg-brand-700 px-4 py-2 text-sm font-medium text-white hover:bg-brand-800 disabled:opacity-50"
          >
            {busy ? 'Saving…' : 'Save settings'}
          </button>
        </div>
      </form>
    </section>
  );
}

'use client';

import { useEffect, useState, type FormEvent, type JSX } from 'react';
import { useRouter } from 'next/navigation';
import {
  isValidTimeZone,
  utcToZonedDateTime,
  zonedDateTimeToUtc,
  type RegistrationPeriodInput,
} from '@baseball/shared';
import type { RegistrationPeriodView } from '@/lib/services/registration/registration-periods';
import { ageRangeLabel, PERIOD_STATUS_LABEL } from '@/lib/registration/registration-labels';

export type RegistrationPeriodStatus = RegistrationPeriodView['status'];

export type SavePeriodResult = { error: string } | { error: null; periodId: string };

export interface RegistrationPeriodEditorActions {
  save: (input: RegistrationPeriodInput) => Promise<SavePeriodResult>;
  setStatus: (input: {
    periodId: string;
    status: RegistrationPeriodStatus;
    expectedUpdatedAt: string;
  }) => Promise<string | null>;
}

export interface RegistrationLeagueOption {
  id: string;
  name: string;
  ageMin: number | null;
  ageMax: number | null;
}

const GENERIC_FAILURE = 'Something went wrong. Please try again.';

const STATUS_CHANGES: Record<RegistrationPeriodStatus, { status: RegistrationPeriodStatus; label: string }[]> = {
  draft: [
    { status: 'published', label: 'Publish' },
    { status: 'archived', label: 'Close' },
  ],
  published: [
    { status: 'archived', label: 'Close registration' },
    { status: 'draft', label: 'Unpublish' },
  ],
  archived: [{ status: 'draft', label: 'Reopen as draft' }],
};

const inputClass = 'mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900';
const labelClass = 'text-sm font-medium text-gray-700';

/**
 * An organization's registration period: season, dates, the age-as-of date,
 * contact, intro and waiver, and which of its leagues it offers (each with the
 * age range its league admin set, read-only here); then publish or close it.
 */
export function RegistrationPeriodEditor({
  organizationId,
  leagues,
  period,
  periodHrefPrefix,
  actions,
}: {
  organizationId: string;
  leagues: RegistrationLeagueOption[];
  period: RegistrationPeriodView | null;
  /** Where a newly created period opens: the prefix plus its id. */
  periodHrefPrefix: string;
  actions: RegistrationPeriodEditorActions;
}): JSX.Element {
  const router = useRouter();
  const opens = period ? utcToZonedDateTime(period.opensAt, period.timeZone) : { date: '', time: '00:00' };
  const closes = period ? utcToZonedDateTime(period.closesAt, period.timeZone) : { date: '', time: '23:59' };
  const [seasonName, setSeasonName] = useState(period?.seasonName ?? '');
  const [opensDate, setOpensDate] = useState(opens.date);
  const [opensTime, setOpensTime] = useState(opens.time);
  const [closesDate, setClosesDate] = useState(closes.date);
  const [closesTime, setClosesTime] = useState(closes.time);
  const [timeZone, setTimeZone] = useState(period?.timeZone ?? '');
  const [ageAsOf, setAgeAsOf] = useState(period?.ageAsOf ?? '');
  const [contactEmail, setContactEmail] = useState(period?.contactEmail ?? '');
  const [contactPhone, setContactPhone] = useState(period?.contactPhone ?? '');
  const [introText, setIntroText] = useState(period?.introText ?? '');
  const [waiverText, setWaiverText] = useState(period?.waiverText ?? '');
  const [offered, setOffered] = useState<Set<string>>(
    new Set(period ? period.leagues.filter((l) => l.isOffered).map((l) => l.leagueId) : []),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // A new period starts in the admin's own zone, set after hydration so the server render matches.
  useEffect(() => {
    if (!period) setTimeZone((current) => current || Intl.DateTimeFormat().resolvedOptions().timeZone);
  }, [period]);

  function toggleLeague(leagueId: string, on: boolean): void {
    setOffered((current) => {
      const next = new Set(current);
      if (on) next.add(leagueId);
      else next.delete(leagueId);
      return next;
    });
  }

  function buildInput(): RegistrationPeriodInput | string {
    const zone = timeZone.trim();
    if (!isValidTimeZone(zone)) return 'Enter a time zone like America/Boise.';
    let opensAt: string;
    let closesAt: string;
    try {
      opensAt = zonedDateTimeToUtc(opensDate, opensTime, zone);
      closesAt = zonedDateTimeToUtc(closesDate, closesTime, zone);
    } catch {
      return 'Enter when registration opens and closes.';
    }
    if (Date.parse(closesAt) <= Date.parse(opensAt)) return 'Registration must close after it opens.';
    if (offered.size === 0) return 'Offer at least one league.';
    const previouslyListed = period?.leagues.map((l) => l.leagueId) ?? [];
    const leagueIds = [...new Set([...leagues.map((l) => l.id).filter((id) => offered.has(id)), ...previouslyListed])];
    const phone = contactPhone.trim();
    return {
      ...(period ? { periodId: period.id, expectedUpdatedAt: period.updatedAt } : {}),
      organizationId,
      seasonName: seasonName.trim(),
      opensAt,
      closesAt,
      timeZone: zone,
      ageAsOf,
      introText: introText.trim() === '' ? null : introText.trim(),
      waiverText: waiverText.trim(),
      contactEmail: contactEmail.trim(),
      ...(phone ? { contactPhone: phone } : {}),
      leagues: leagueIds.map((leagueId) => ({ leagueId, isOffered: offered.has(leagueId) })),
    };
  }

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    setNotice(null);
    const input = buildInput();
    if (typeof input === 'string') {
      setError(input);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await actions.save(input);
      if (result.error !== null) {
        setError(result.error);
        return;
      }
      if (!period) {
        router.push(`${periodHrefPrefix}${encodeURIComponent(result.periodId)}`);
        return;
      }
      setNotice('Saved.');
      router.refresh();
    } catch (err) {
      console.error('[registration] period save failed:', err);
      setError(GENERIC_FAILURE);
    } finally {
      setBusy(false);
    }
  }

  async function changeStatus(status: RegistrationPeriodStatus): Promise<void> {
    if (!period) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const message = await actions.setStatus({ periodId: period.id, status, expectedUpdatedAt: period.updatedAt });
      if (message) {
        setError(message);
        return;
      }
      router.refresh();
    } catch (err) {
      console.error('[registration] period status change failed:', err);
      setError(GENERIC_FAILURE);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="registration-period-heading" className="space-y-4 rounded-lg border border-gray-200 bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="registration-period-heading" className="text-lg font-bold text-gray-900">
            {period ? period.seasonName : 'New registration period'}
          </h2>
          {period ? (
            <p className="text-sm text-gray-600">
              {PERIOD_STATUS_LABEL[period.status]}
              {period.status === 'published' ? ' — the form is open between its dates.' : ''}
            </p>
          ) : (
            <p className="text-sm text-gray-600">Save it as a draft, then publish it when it&apos;s ready.</p>
          )}
        </div>
        {period ? (
          <div className="flex flex-wrap gap-2">
            {STATUS_CHANGES[period.status].map((change) => (
              <button
                key={change.status}
                type="button"
                disabled={busy}
                onClick={() => void changeStatus(change.status)}
                className={
                  change.status === 'published'
                    ? 'rounded-lg bg-brand-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-800 disabled:opacity-50'
                    : 'rounded-lg border border-gray-300 px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50'
                }
              >
                {change.label}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      <form onSubmit={(event) => void submit(event)} className="grid gap-3 sm:grid-cols-2">
        <label className={`${labelClass} sm:col-span-2`}>
          Season name
          <input
            required
            maxLength={60}
            placeholder="Spring 2027"
            value={seasonName}
            onChange={(e) => setSeasonName(e.target.value)}
            className={inputClass}
          />
        </label>
        <label className={labelClass}>
          Opens on
          <input type="date" required value={opensDate} onChange={(e) => setOpensDate(e.target.value)} className={inputClass} />
        </label>
        <label className={labelClass}>
          Opens at
          <input type="time" required value={opensTime} onChange={(e) => setOpensTime(e.target.value)} className={inputClass} />
        </label>
        <label className={labelClass}>
          Closes on
          <input type="date" required value={closesDate} onChange={(e) => setClosesDate(e.target.value)} className={inputClass} />
        </label>
        <label className={labelClass}>
          Closes at
          <input type="time" required value={closesTime} onChange={(e) => setClosesTime(e.target.value)} className={inputClass} />
        </label>
        <label className={labelClass}>
          Time zone
          <input
            required
            placeholder="America/Boise"
            value={timeZone}
            onChange={(e) => setTimeZone(e.target.value)}
            className={inputClass}
          />
        </label>
        <label className={labelClass}>
          Age as of
          <input type="date" required value={ageAsOf} onChange={(e) => setAgeAsOf(e.target.value)} className={inputClass} />
          <span className="mt-1 block text-xs font-normal text-gray-500">A child&apos;s age on this date picks their league.</span>
        </label>
        <label className={labelClass}>
          Contact email
          <input
            type="email"
            required
            maxLength={200}
            value={contactEmail}
            onChange={(e) => setContactEmail(e.target.value)}
            className={inputClass}
          />
        </label>
        <label className={labelClass}>
          Contact phone (optional)
          <input type="tel" maxLength={30} value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} className={inputClass} />
        </label>
        <label className={`${labelClass} sm:col-span-2`}>
          Introduction (optional)
          <textarea rows={3} maxLength={2000} value={introText} onChange={(e) => setIntroText(e.target.value)} className={inputClass} />
        </label>
        <label className={`${labelClass} sm:col-span-2`}>
          Waiver
          <textarea
            required
            rows={6}
            maxLength={10000}
            value={waiverText}
            onChange={(e) => setWaiverText(e.target.value)}
            className={inputClass}
          />
        </label>

        <fieldset className="space-y-2 sm:col-span-2">
          <legend className={labelClass}>Leagues offered</legend>
          {leagues.length === 0 ? <p className="text-sm text-gray-500">This organization has no leagues yet.</p> : null}
          {leagues.map((league) => (
            <label key={league.id} className="flex items-center gap-2 text-sm text-gray-800">
              <input
                type="checkbox"
                checked={offered.has(league.id)}
                onChange={(e) => toggleLeague(league.id, e.target.checked)}
              />
              <span>
                {league.name}
                <span className="text-gray-500"> · {ageRangeLabel(league.ageMin, league.ageMax)}</span>
              </span>
            </label>
          ))}
          <p className="text-xs text-gray-500">Each league&apos;s admin sets its ages and fee on its own Registration page.</p>
        </fieldset>

        {error ? (
          <p role="alert" className="text-sm text-red-700 sm:col-span-2">
            {error}
          </p>
        ) : null}
        {notice ? <p className="text-sm text-green-700 sm:col-span-2">{notice}</p> : null}
        <div className="sm:col-span-2">
          <button
            type="submit"
            disabled={busy}
            className="rounded-lg bg-brand-700 px-4 py-2 text-sm font-medium text-white hover:bg-brand-800 disabled:opacity-50"
          >
            {busy ? 'Saving…' : period ? 'Save period' : 'Create period'}
          </button>
        </div>
      </form>
    </section>
  );
}

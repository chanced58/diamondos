'use client';

import { useRef, useState, type FormEvent, type JSX } from 'react';
import { useRouter } from 'next/navigation';
import {
  checkAnswers,
  eligibleLeagueIds,
  questionsForLeague,
  REGISTRATION_MAX_PLAYERS,
  type RegistrationQuestion,
} from '@baseball/shared';
import { QUESTIONS_CHANGED, WAIVER_CHANGED } from '@/lib/registration/registration-messages';
import type { PublicRegistrationForm, SubmittedRegistration } from '@/lib/services/registration/public-registration';
import { RegistrationConfirmation } from './RegistrationConfirmation';
import { LegalLinks } from '@/components/LegalLinks';
import { feeLabel, formatFee } from './money';

type FormLeague = PublicRegistrationForm['leagues'][number];
type OpenForm = PublicRegistrationForm & { period: NonNullable<PublicRegistrationForm['period']> };

interface PlayerDraft {
  key: number;
  firstName: string;
  lastName: string;
  dateOfBirth: string;
  chosenLeagueId: string;
  answers: Record<string, unknown>;
}

const INPUT = 'w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-app-fg';
const LABEL = 'block text-sm font-medium text-app-fg';
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const newPlayer = (key: number): PlayerDraft => ({
  key,
  firstName: '',
  lastName: '',
  dateOfBirth: '',
  chosenLeagueId: '',
  answers: {},
});

function Field({ label, children }: { label: string; children: (id: string) => JSX.Element }): JSX.Element {
  const id = `reg-${label.replace(/\W+/g, '-').toLowerCase()}`;
  return (
    <div className="space-y-1">
      <label htmlFor={id} className={LABEL}>
        {label}
      </label>
      {children(id)}
    </div>
  );
}

function TextField({
  label,
  value,
  onChange,
  type = 'text',
  autoComplete,
  max,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: string;
  autoComplete?: string;
  max?: string;
}): JSX.Element {
  return (
    <Field label={label}>
      {(id) => (
        <input
          id={id}
          type={type}
          value={value}
          max={max}
          autoComplete={autoComplete}
          required
          className={INPUT}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </Field>
  );
}

/** Hex SHA-256 of the waiver text as shown; null where the browser can't hash (the form then sends the server's). */
async function waiverHash(text: string): Promise<string | null> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle || typeof TextEncoder === 'undefined') return null;
  try {
    const digest = await subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  } catch {
    return null;
  }
}

/** "Contact rec@example.com or 555-0100." when the organization gave a phone. */
function contactText(email: string, phone: string | null): string {
  return phone ? `${email} or ${phone}` : email;
}

/** The league the player is placed in: their pick when it fits, else the only fit. */
function effectiveLeagueId(player: PlayerDraft, fitting: FormLeague[]): string {
  if (fitting.some((l) => l.leagueId === player.chosenLeagueId)) return player.chosenLeagueId;
  return fitting.length === 1 ? fitting[0].leagueId : '';
}

function QuestionInput({
  question,
  value,
  onChange,
  idPrefix,
}: {
  question: RegistrationQuestion;
  value: unknown;
  onChange: (value: unknown) => void;
  idPrefix: string;
}): JSX.Element {
  const id = `${idPrefix}-${question.id}`;
  const label = `${question.label}${question.required ? '' : ' (optional)'}`;
  const help = question.helpText ? <p className="text-xs text-app-fg-muted">{question.helpText}</p> : null;

  if (question.kind === 'short_text' || question.kind === 'long_text') {
    const Tag = question.kind === 'long_text' ? 'textarea' : 'input';
    return (
      <div className="space-y-1">
        <label htmlFor={id} className={LABEL}>
          {label}
        </label>
        {help}
        <Tag id={id} className={INPUT} value={typeof value === 'string' ? value : ''} onChange={(e) => onChange(e.target.value)} />
      </div>
    );
  }
  if (question.kind === 'single_choice') {
    return (
      <div className="space-y-1">
        <label htmlFor={id} className={LABEL}>
          {label}
        </label>
        {help}
        <select id={id} className={INPUT} value={typeof value === 'string' ? value : ''} onChange={(e) => onChange(e.target.value)}>
          <option value="">Choose…</option>
          {question.options.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      </div>
    );
  }
  if (question.kind === 'multi_choice') {
    const chosen = Array.isArray(value) ? (value as string[]) : [];
    return (
      <fieldset className="space-y-1">
        <legend className={LABEL}>{label}</legend>
        {help}
        {question.options.map((option) => (
          <label key={option} className="flex items-center gap-2 text-sm text-app-fg">
            <input
              type="checkbox"
              checked={chosen.includes(option)}
              onChange={(e) => onChange(e.target.checked ? [...chosen, option] : chosen.filter((o) => o !== option))}
            />
            {option}
          </label>
        ))}
      </fieldset>
    );
  }
  return (
    <fieldset className="space-y-1">
      <legend className={LABEL}>{label}</legend>
      {help}
      {([true, false] as const).map((answer) => (
        <label key={String(answer)} className="mr-4 inline-flex items-center gap-2 text-sm text-app-fg">
          <input type="radio" name={id} checked={value === answer} onChange={() => onChange(answer)} />
          {answer ? 'Yes' : 'No'}
        </label>
      ))}
    </fieldset>
  );
}

export function RegistrationForm({ form }: { form: OpenForm }): JSX.Element {
  const { period } = form;
  const router = useRouter();
  // Kept across a network error or a server failure (the first submit may have been stored, and a
  // retry returns its result); replaced after a refusal, which stored nothing, so the corrected
  // form isn't answered with an earlier result.
  const idempotencyKey = useRef('');
  if (!idempotencyKey.current) idempotencyKey.current = crypto.randomUUID();
  const nextKey = useRef(1);
  const [parent, setParent] = useState({ firstName: '', lastName: '', email: '', phone: '' });
  const [emergency, setEmergency] = useState({ name: '', phone: '' });
  const [players, setPlayers] = useState<PlayerDraft[]>([newPlayer(0)]);
  const [waiverAccepted, setWaiverAccepted] = useState(false);
  const [website, setWebsite] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<SubmittedRegistration | null>(null);
  // The waiver or the questions changed since the form loaded: the family loads the latest form
  // (their entries are kept) and reviews it before submitting again.
  const [outdated, setOutdated] = useState<'waiver' | 'questions' | null>(null);

  if (result) {
    return (
      <RegistrationConfirmation
        result={result}
        seasonName={period.seasonName}
        contactEmail={period.contactEmail}
        contactPhone={period.contactPhone}
      />
    );
  }

  const today = new Date().toISOString().slice(0, 10);

  const fittingFor = (player: PlayerDraft): FormLeague[] => {
    if (!DATE_PATTERN.test(player.dateOfBirth)) return [];
    const ids = new Set(eligibleLeagueIds(player.dateOfBirth, period.ageAsOf, form.leagues));
    return form.leagues.filter((l) => ids.has(l.leagueId));
  };
  const chosenFor = (player: PlayerDraft): FormLeague | null => {
    const id = effectiveLeagueId(player, fittingFor(player));
    return form.leagues.find((l) => l.leagueId === id) ?? null;
  };

  const updatePlayer = (key: number, patch: Partial<PlayerDraft>) =>
    setPlayers((current) => current.map((p) => (p.key === key ? { ...p, ...patch } : p)));

  const chosen = players.map(chosenFor);
  const totalCents = chosen.reduce((sum, league) => sum + (league && !league.waitlistOnly ? (league.feeCents ?? 0) : 0), 0);
  const feeToBeAnnounced = chosen.some((league) => !!league && !league.waitlistOnly && league.feeCents === null);
  const paymentInstructions = Array.from(
    new Set(
      chosen
        .filter((l): l is FormLeague => !!l && !l.waitlistOnly && (l.feeCents ?? 0) > 0)
        .map((l) => l.paymentInstructions)
        .filter((text): text is string => !!text),
    ),
  );

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setOutdated(null);

    const playerBodies = [];
    for (const [index, player] of players.entries()) {
      const league = chosen[index];
      if (!league) {
        setError(`Choose a league for player ${index + 1}.`);
        return;
      }
      const questions = questionsForLeague(form.questions, league.leagueId);
      const checked = checkAnswers(questions, player.answers);
      if (!checked.ok) {
        setError(`Player ${index + 1}: ${checked.error}`);
        return;
      }
      const answers = Object.fromEntries(checked.answers.map((a) => [a.questionId, a.value]));
      playerBodies.push({
        firstName: player.firstName,
        lastName: player.lastName,
        dateOfBirth: player.dateOfBirth,
        periodLeagueId: league.periodLeagueId,
        answers,
      });
    }

    setSubmitting(true);
    try {
      const waiverSha256 = (await waiverHash(period.waiverText)) ?? period.waiverSha256;
      const response = await fetch('/api/registrations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          periodId: period.id,
          idempotencyKey: idempotencyKey.current,
          parent,
          emergency,
          players: playerBodies,
          waiverAccepted,
          waiverSha256,
          questionsRevision: period.questionsRevision,
          website,
        }),
      });
      const body = (await response.json().catch(() => null)) as (SubmittedRegistration & { error?: string }) | null;
      if (!response.ok || !body || !Array.isArray(body.registrations)) {
        // A refusal (4xx) stored nothing: the next submit is a new one.
        if (!response.ok && response.status < 500) idempotencyKey.current = crypto.randomUUID();
        setError(body?.error ?? 'Something went wrong. Please try again.');
        if (body?.error === WAIVER_CHANGED) setOutdated('waiver');
        else if (body?.error === QUESTIONS_CHANGED) setOutdated('questions');
        return;
      }
      setResult(body);
    } catch {
      setError('We couldn’t reach the server. Check your connection and try again.');
    } finally {
      setSubmitting(false);
    }
  }

  function loadLatestForm() {
    // A changed waiver must be accepted again; the refreshed props carry the new text and questions.
    if (outdated === 'waiver') setWaiverAccepted(false);
    setOutdated(null);
    setError(null);
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} className="space-y-8">
      <fieldset className="space-y-3 rounded-xl border border-gray-200 bg-white p-4">
        <legend className="px-1 text-lg font-semibold text-app-fg">Parent or guardian</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField label="Parent first name" value={parent.firstName} autoComplete="given-name" onChange={(v) => setParent({ ...parent, firstName: v })} />
          <TextField label="Parent last name" value={parent.lastName} autoComplete="family-name" onChange={(v) => setParent({ ...parent, lastName: v })} />
          <TextField label="Parent email" type="email" value={parent.email} autoComplete="email" onChange={(v) => setParent({ ...parent, email: v })} />
          <TextField label="Parent phone" type="tel" value={parent.phone} autoComplete="tel" onChange={(v) => setParent({ ...parent, phone: v })} />
        </div>
      </fieldset>

      <fieldset className="space-y-3 rounded-xl border border-gray-200 bg-white p-4">
        <legend className="px-1 text-lg font-semibold text-app-fg">Emergency contact</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField label="Emergency contact name" value={emergency.name} onChange={(v) => setEmergency({ ...emergency, name: v })} />
          <TextField label="Emergency contact phone" type="tel" value={emergency.phone} onChange={(v) => setEmergency({ ...emergency, phone: v })} />
        </div>
      </fieldset>

      {players.map((player, index) => {
        const number = index + 1;
        const fitting = fittingFor(player);
        const league = chosen[index];
        const hasBirthdate = DATE_PATTERN.test(player.dateOfBirth);
        const questions = league ? questionsForLeague(form.questions, league.leagueId) : [];
        return (
          <fieldset key={player.key} className="space-y-3 rounded-xl border border-gray-200 bg-white p-4">
            <legend className="px-1 text-lg font-semibold text-app-fg">Player {number}</legend>
            <div className="grid gap-3 sm:grid-cols-3">
              <TextField label={`Player ${number} first name`} value={player.firstName} onChange={(v) => updatePlayer(player.key, { firstName: v })} />
              <TextField label={`Player ${number} last name`} value={player.lastName} onChange={(v) => updatePlayer(player.key, { lastName: v })} />
              <TextField label={`Player ${number} birthdate`} type="date" max={today} value={player.dateOfBirth} onChange={(v) => updatePlayer(player.key, { dateOfBirth: v })} />
            </div>

            {hasBirthdate && fitting.length === 0 ? (
              <p className="text-sm text-app-fg-muted">
                No league fits this birthdate. Contact {contactText(period.contactEmail, period.contactPhone)}.
              </p>
            ) : null}
            {fitting.length > 0 ? (
              <Field label={`Player ${number} league`}>
                {(id) => (
                  <select
                    id={id}
                    required
                    className={INPUT}
                    value={league?.leagueId ?? ''}
                    onChange={(e) => updatePlayer(player.key, { chosenLeagueId: e.target.value, answers: {} })}
                  >
                    <option value="">Choose a league…</option>
                    {fitting.map((l) => (
                      <option key={l.leagueId} value={l.leagueId}>
                        {l.name}
                        {l.waitlistOnly ? ' (Waitlist)' : ''}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            ) : null}

            {league ? (
              <>
                {questions.map((question) => (
                  <QuestionInput
                    key={question.id}
                    idPrefix={`reg-p${number}`}
                    question={question}
                    value={player.answers[question.id]}
                    onChange={(value) => updatePlayer(player.key, { answers: { ...player.answers, [question.id]: value } })}
                  />
                ))}
                <p className="text-sm text-app-fg-muted">
                  {league.waitlistOnly ? 'Waitlist: this league is full, so you will be added to the waitlist.' : feeLabel(league.feeCents)}
                </p>
              </>
            ) : null}

            {players.length > 1 ? (
              <button
                type="button"
                className="text-sm font-semibold text-app-fg-muted hover:text-app-fg"
                onClick={() => setPlayers((current) => current.filter((p) => p.key !== player.key))}
              >
                Remove player {number}
              </button>
            ) : null}
          </fieldset>
        );
      })}

      {players.length < REGISTRATION_MAX_PLAYERS ? (
        <button
          type="button"
          className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-semibold text-app-fg hover:border-gray-400"
          onClick={() => setPlayers((current) => [...current, newPlayer(nextKey.current++)])}
        >
          Add another player
        </button>
      ) : null}

      <section className="space-y-2 rounded-xl border border-gray-200 bg-white p-4" aria-label="Fee summary">
        <h2 className="text-lg font-semibold text-app-fg">Fees</h2>
        <ul className="space-y-1 text-sm">
          {players.map((player, index) => {
            const league = chosen[index];
            return (
              <li key={player.key} className="flex justify-between gap-2 text-app-fg">
                <span>
                  {player.firstName.trim() || `Player ${index + 1}`}
                  {league ? ` · ${league.name}` : ''}
                </span>
                <span>{league ? (league.waitlistOnly ? 'Waitlist' : feeLabel(league.feeCents)) : '—'}</span>
              </li>
            );
          })}
        </ul>
        <p className="flex justify-between border-t border-gray-200 pt-2 text-sm font-semibold text-app-fg">
          <span>Total</span>
          <span>{totalCents > 0 ? formatFee(totalCents) : feeLabel(feeToBeAnnounced ? null : 0)}</span>
        </p>
        {paymentInstructions.map((text) => (
          <p key={text} className="whitespace-pre-line text-sm text-app-fg-muted">
            {text}
          </p>
        ))}
        <p className="text-xs text-app-fg-muted">Nothing is charged here. The league will tell you how to pay.</p>
      </section>

      <section className="space-y-2 rounded-xl border border-gray-200 bg-white p-4">
        <h2 className="text-lg font-semibold text-app-fg">Waiver</h2>
        <div tabIndex={0} className="max-h-48 overflow-y-auto whitespace-pre-line rounded-lg border border-gray-200 p-3 text-sm text-app-fg-muted">
          {period.waiverText}
        </div>
        <label className="flex items-start gap-2 text-sm text-app-fg">
          <input type="checkbox" required checked={waiverAccepted} onChange={(e) => setWaiverAccepted(e.target.checked)} className="mt-1" />
          I am the parent or legal guardian, or the player is 18 or older, and I agree
        </label>
      </section>

      <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
        <label>
          Website
          <input type="text" name="website" tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
        </label>
      </div>

      {error ? (
        <div role="alert" className="space-y-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          <p>{error}</p>
          {outdated ? (
            <button type="button" onClick={loadLatestForm} className="font-semibold underline">
              Load the latest form
            </button>
          ) : null}
        </div>
      ) : null}

      <LegalLinks />
      <button
        type="submit"
        disabled={submitting}
        className="rounded-lg bg-brand-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-60"
      >
        {submitting ? 'Submitting…' : 'Submit registration'}
      </button>
    </form>
  );
}

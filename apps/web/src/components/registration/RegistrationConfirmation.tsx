import type { JSX } from 'react';
import type { SubmittedRegistration } from '@/lib/services/registration/public-registration';
import { feeLabel, formatFee } from './money';

export interface ConfirmationLeague {
  name: string;
  paymentInstructions: string | null;
}

/** What the family sees after a successful submit. Waitlisted players stay out of the total due. */
export function RegistrationConfirmation({
  result,
  seasonName,
  leagues,
}: {
  result: SubmittedRegistration;
  seasonName: string;
  leagues: ConfirmationLeague[];
}): JSX.Element {
  const totalDue = result.registrations.reduce((sum, r) => sum + (r.waitlisted ? 0 : (r.feeCents ?? 0)), 0);
  const instructionsByLeague = new Map(leagues.map((l) => [l.name, l.paymentInstructions]));
  const instructions = Array.from(
    new Set(
      result.registrations
        .filter((r) => !r.waitlisted && (r.feeCents ?? 0) > 0)
        .map((r) => instructionsByLeague.get(r.leagueName))
        .filter((text): text is string => !!text),
    ),
  );

  return (
    <section className="space-y-4 rounded-xl border border-gray-200 bg-white p-6 shadow-sm" aria-live="polite">
      <h1 className="display text-2xl font-bold">You&apos;re registered for {seasonName}</h1>
      <p className="text-sm text-app-fg-muted">
        The league will confirm each player&apos;s placement. We emailed you a copy of this.
      </p>
      <ul className="divide-y divide-gray-200 rounded-lg border border-gray-200">
        {result.registrations.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
            <span>
              <span className="font-semibold text-app-fg">{r.playerName}</span>
              <span className="text-app-fg-muted"> · {r.leagueName}</span>
            </span>
            <span className="font-semibold text-app-fg">{r.waitlisted ? 'Waitlist' : feeLabel(r.feeCents)}</span>
          </li>
        ))}
      </ul>
      {totalDue > 0 ? (
        <p className="text-sm font-semibold text-app-fg">Total due: {formatFee(totalDue)}</p>
      ) : null}
      {instructions.length > 0 ? (
        <div className="space-y-1 text-sm">
          <h2 className="font-semibold text-app-fg">How to pay</h2>
          {instructions.map((text) => (
            <p key={text} className="whitespace-pre-line text-app-fg-muted">
              {text}
            </p>
          ))}
        </div>
      ) : null}
    </section>
  );
}

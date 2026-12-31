'use client';

import { useId, useState, type JSX } from 'react';
import { PLAN_NAMES, buildBill } from '@baseball/shared';
import { formatCents } from '@/lib/billing/format';
import { BILLING_PRICES } from '@/lib/billing/prices';
import { LEAGUE_TIERS, MAX_CALCULATOR_TEAMS, parseTeamCount } from '@/lib/pricing/league-pricing';

const STARTING_TEAMS = '10';

/** The monthly total of each league plan for a number of teams, as Billing would work it out. */
export function LeagueCostCalculator(): JSX.Element {
  const [typed, setTyped] = useState(STARTING_TEAMS);
  const inputId = useId();
  const messageId = useId();
  const teams = parseTeamCount(typed);

  return (
    <div className="card" style={{ padding: 28, textAlign: 'center' }}>
      <label htmlFor={inputId} style={{ display: 'block', fontSize: 14, fontWeight: 600, marginBottom: 8 }}>
        Number of teams
      </label>
      <input
        id={inputId}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        value={typed}
        onChange={(event) => setTyped(event.target.value)}
        aria-invalid={teams === null}
        aria-describedby={messageId}
        className="w-28 rounded-lg border border-gray-300 bg-white px-3 py-2 text-center text-lg text-gray-900 focus:outline-none focus:ring-2 focus:ring-brand-500"
      />
      <p id={messageId} aria-live="polite" style={{ fontSize: 13, color: 'var(--app-fg-muted)', margin: '8px 0 0' }}>
        {teams === null ? `Enter 1 to ${MAX_CALCULATOR_TEAMS} teams.` : ''}
      </p>
      {/* Stays mounted, so totals that come back after a bad count are announced too. */}
      <div aria-live="polite" aria-atomic="true">
        {teams !== null && (
          <dl
            style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 16, margin: '12px 0 0' }}
          >
            {LEAGUE_TIERS.map((tier) => {
              const bill = buildBill('organization', { tier, period: 'monthly', playerProfiles: false }, teams, 0, BILLING_PRICES);
              return (
                <div key={tier}>
                  <dt style={{ fontSize: 14, fontWeight: 600 }}>{PLAN_NAMES[tier]}</dt>
                  <dd style={{ margin: 0 }}>
                    <span className="display" style={{ fontSize: 32 }}>{bill ? formatCents(bill.totalCents) : '—'}</span>
                    <span style={{ display: 'block', fontSize: 13, color: 'var(--app-fg-subtle)' }}>per month</span>
                  </dd>
                </div>
              );
            })}
          </dl>
        )}
      </div>
    </div>
  );
}

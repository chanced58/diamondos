import type { JSX } from 'react';
import type { BillLine, BillingPeriod } from '@baseball/shared';
import { formatCents, perPeriod } from '@/lib/billing/format';

/** What a bill is made of: a line each for a league's base fee, teams and player profiles, then the total. */
export function BillLines({
  bill,
  period,
}: {
  bill: { lines: BillLine[]; totalCents: number };
  period: BillingPeriod;
}): JSX.Element {
  return (
    <dl className="text-sm text-gray-700">
      {bill.lines.map((line) => (
        <div key={line.kind} className="flex flex-wrap justify-between gap-x-4 py-1">
          <dt>
            {line.label}{' '}
            {/* The base fee is charged once, so it has no quantity. */}
            {line.kind !== 'base' && (
              <span className="whitespace-nowrap text-gray-500">{`${line.quantity.toLocaleString('en-US')} × ${formatCents(line.unitCents)}`}</span>
            )}
          </dt>
          <dd className="tabular-nums">{formatCents(line.totalCents)}</dd>
        </div>
      ))}
      <div className="flex flex-wrap justify-between gap-x-4 border-t border-gray-200 pt-2 font-semibold text-gray-900">
        <dt>Total</dt>
        <dd className="tabular-nums">{`${formatCents(bill.totalCents)} ${perPeriod(period)}`}</dd>
      </div>
    </dl>
  );
}

import type { JSX } from 'react';
import type { PricingCell, PricingPlanCard, PricingSection } from '@/lib/pricing/pricing-plans';

function Cell({ value }: { value: PricingCell }): JSX.Element {
  if (typeof value === 'string') return <span style={{ fontSize: 13, fontWeight: 600 }}>{value}</span>;
  if (value) {
    return (
      <span style={{ color: 'rgb(var(--dos-fg-turf-700))', fontWeight: 700 }}>
        <span aria-hidden>✓</span>
        <span className="sr-only">Included</span>
      </span>
    );
  }
  return (
    <span style={{ color: 'var(--app-fg-subtle)' }}>
      <span aria-hidden>—</span>
      <span className="sr-only">Not included</span>
    </span>
  );
}

/** Plans across, features down, in sections. */
export function ComparisonTable({
  plans,
  sections,
}: {
  plans: Array<Pick<PricingPlanCard, 'tier' | 'name'>>;
  sections: PricingSection[];
}): JSX.Element {
  const cellStyle = { padding: '12px 16px', textAlign: 'center' as const, borderTop: '1px solid var(--app-border)' };
  return (
    <div className="card" style={{ padding: 0, overflowX: 'auto', position: 'relative' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 780 }}>
        <thead>
          <tr>
            <th scope="col" style={{ padding: '16px', textAlign: 'left', fontSize: 13, color: 'var(--app-fg-subtle)', fontWeight: 600 }}>
              Feature
            </th>
            {plans.map((plan) => (
              <th key={plan.tier} scope="col" className="display" style={{ padding: '16px', fontSize: 18, width: 140 }}>
                {plan.name}
              </th>
            ))}
          </tr>
        </thead>
        {sections.map((section) => (
          <tbody key={section.key}>
            <tr>
              <th
                scope="colgroup"
                colSpan={plans.length + 1}
                className="eyebrow"
                style={{ textAlign: 'left', padding: '20px 16px 8px', color: 'rgb(var(--dos-fg-turf-700))', borderTop: '1px solid var(--app-border)' }}
              >
                {section.title}
              </th>
            </tr>
            {section.rows.map((row) => (
              <tr key={row.key}>
                <th scope="row" style={{ ...cellStyle, textAlign: 'left', fontWeight: 400 }}>
                  <div style={{ fontSize: 14, fontWeight: 600 }}>{row.label}</div>
                  <div style={{ fontSize: 12, color: 'var(--app-fg-muted)', marginTop: 2 }}>{row.description}</div>
                </th>
                {plans.map((plan) => (
                  <td key={plan.tier} style={cellStyle}>
                    <Cell value={row.cells[plan.tier] ?? false} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </div>
  );
}

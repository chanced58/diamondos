/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';
import { HistoryStandingsTable } from '../HistoryStandingsTable';

describe('HistoryStandingsTable', () => {
  it('shows the columns Team GP W L T PCT GB RF RA DIFF', () => {
    render(
      <HistoryStandingsTable
        rows={[
          { key: 'a', name: 'Isotopes', gamesPlayed: 3, wins: 2, losses: 1, ties: 0, pct: 2 / 3, gamesBack: null, rf: 20, ra: 10, diff: 10 },
          { key: 'b', name: 'Athletics', gamesPlayed: 3, wins: 1, losses: 2, ties: 0, pct: 1 / 3, gamesBack: 1, rf: 10, ra: 20, diff: -10 },
        ]}
      />,
    );
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual([
      'Team', 'GP', 'W', 'L', 'T', 'PCT', 'GB', 'RF', 'RA', 'DIFF',
    ]);
    const rows = screen.getAllByRole('row').slice(1).map((r) => Array.from(r.querySelectorAll('td, th')).map((c) => c.textContent));
    expect(rows).toEqual([
      ['Isotopes', '3', '2', '1', '0', '.667', '—', '20', '10', '+10'],
      ['Athletics', '3', '1', '2', '0', '.333', '1', '10', '20', '-10'],
    ]);
  });

  it('shows the no-regular-season message', () => {
    render(<HistoryStandingsTable rows={[]} />);
    expect(screen.getByText('No regular-season games were imported for this season.')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });
});

/** @jest-environment jsdom */
import { render, screen, within } from '@testing-library/react';
import { derivePitchingStats, type PitchingStats } from '@baseball/shared';
import { GameStatsClient, type GameStatsClientProps } from '../GameStatsClient';

const [blank] = derivePitchingStats(
  [{
    game_id: 'g', event_type: 'imported_player_line', payload: {
      playerId: 'x', pitching: { outs: 24, h: 16, r: 9, er: 6, bb: 2, so: 3, hbp: 0, wp: 1 },
    },
  }] as never,
  [{ id: 'x', firstName: 'X', lastName: '' }],
).values();

function pitcher(id: string, over: Partial<PitchingStats> = {}): PitchingStats {
  return { ...blank, playerId: id, playerName: id, ...over };
}

function renderPitching(ourPitching: PitchingStats[], importedPitching: GameStatsClientProps['importedPitching']) {
  render(
    <GameStatsClient
      game={{ id: 'g', opponentName: 'Tigers', locationType: 'home', neutralHomeTeam: null, status: 'completed', teamName: 'Hawks' }}
      ourBatting={[]} oppBatting={[]} ourPitching={ourPitching} oppPitching={[]} ourFielding={[]} oppFielding={[]}
      lineScore={{ awayRunsByInning: [], homeRunsByInning: [], awayRuns: 9, homeRuns: 8, awayHits: 16, homeHits: 14, awayErrors: 0, homeErrors: 3 }}
      baserunning={{}}
      importedPitching={importedPitching}
    />,
  );
}

/** One pitching row's cells by column label. */
function cells(rowName: string): Record<string, string> {
  const table = screen.getByRole('columnheader', { name: 'Pitcher' }).closest('table')!;
  const labels = within(table).getAllByRole('columnheader').map((th) => th.textContent ?? '');
  const row = within(table).getByRole('cell', { name: rowName }).closest('tr')!;
  return Object.fromEntries(within(row).getAllByRole('cell').map((td, i) => [labels[i], td.textContent ?? '']));
}

describe('GameStatsClient pitching', () => {
  it("should show an imported pitcher's pitches and batters faced, and no rates the export lacks", () => {
    renderPitching([pitcher('Adams')], { Adams: { pitches: 129, battersFaced: 44 } });
    const expected = { BF: '44', PC: '129', 'Strike%': '---', '30CNT': '—' };
    expect(cells('Adams')).toMatchObject(expected);
    expect(cells('Totals')).toMatchObject(expected);
  });

  it('should show a dash, not 0, for counts the export did not have', () => {
    renderPitching([pitcher('Adams'), pitcher('Baker')], {
      Adams: { pitches: 0, battersFaced: undefined },
      Baker: { pitches: 20, battersFaced: 5 },
    });
    expect(cells('Adams')).toMatchObject({ BF: '—', PC: '—' });
    expect(cells('Totals')).toMatchObject({ BF: '—', PC: '—' });
  });

  it('should keep the counts of a pitcher scored play by play', () => {
    renderPitching([pitcher('Live', { totalPAs: 10, totalPitches: 40, strikes: 24, strikePercentage: 0.6, threeZeroCountPAs: 1 })], {});
    const expected = { BF: '10', PC: '40', 'Strike%': '60.0%', '30CNT': '1' };
    expect(cells('Live')).toMatchObject(expected);
    expect(cells('Totals')).toMatchObject(expected);
  });
});

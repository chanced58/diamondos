import { ambiguousGameCount, idlessGameDates } from '../ambiguous-games';

const game = (gameDate: string | null, opponentLabel: string | null, externalGameId: string | null = null) => ({
  isSeasonSummary: !gameDate && !externalGameId,
  externalGameId,
  gameDate,
  opponentLabel,
});

describe('idlessGameDates', () => {
  it('should list the dates of game rows with no game id, once each', () => {
    expect(idlessGameDates([game('2009-06-01', 'Rockets'), game('2009-06-01', 'Comets'), game('2009-06-02', 'X', 'g9'), game(null, null)])).toEqual([
      '2009-06-01',
    ]);
  });
});

describe('ambiguousGameCount', () => {
  it('should count games with no id that an earlier import has on the same date against the same opponent', () => {
    const lines = [game('2009-06-01', 'Rockets'), game('2009-06-01', 'Rockets'), game('2009-06-02', 'Comets')];
    const earlier = [{ game_date: '2009-06-01', opponent_label: 'Rockets' }, { game_date: '2009-06-02', opponent_label: 'Owls' }];
    expect(ambiguousGameCount(lines, earlier)).toBe(1);
  });

  it('should not count games with a game id or season lines', () => {
    const earlier = [{ game_date: '2009-06-01', opponent_label: 'Rockets' }];
    expect(ambiguousGameCount([game('2009-06-01', 'Rockets', 'g1'), game(null, null)], earlier)).toBe(0);
  });

  it('should match opponents regardless of case and spacing', () => {
    expect(ambiguousGameCount([game('2009-06-01', ' rockets ')], [{ game_date: '2009-06-01', opponent_label: 'Rockets' }])).toBe(1);
  });
});

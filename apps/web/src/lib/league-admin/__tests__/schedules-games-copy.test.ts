import {
  SCHEDULES_GAMES_TRADE_OFF,
  confirmSchedulesGamesChange,
  schedulesGamesOffQuestion,
} from '../schedules-games-copy';

describe('confirmSchedulesGamesChange', () => {
  it('should turn the switch on without asking', () => {
    const ask = jest.fn();
    expect(confirmSchedulesGamesChange(true, 'Metro League', ask)).toBe(true);
    expect(ask).not.toHaveBeenCalled();
  });

  it('should ask before turning it off, naming the league and the trade-off', () => {
    const ask = jest.fn().mockReturnValue(true);
    expect(confirmSchedulesGamesChange(false, 'Metro League', ask)).toBe(true);
    expect(ask).toHaveBeenCalledWith(schedulesGamesOffQuestion('Metro League'));
    expect(schedulesGamesOffQuestion('Metro League')).toBe(
      `Stop Metro League scheduling its own games? ${SCHEDULES_GAMES_TRADE_OFF}`,
    );
  });

  it('should not turn it off when the question is declined', () => {
    expect(confirmSchedulesGamesChange(false, 'Metro League', () => false)).toBe(false);
  });
});

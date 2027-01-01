/** @jest-environment jsdom */
import { fireEvent, render, screen } from '@testing-library/react';
import { generateScoutingCardAction } from '../actions';
import { ScoutingCardClient } from '../ScoutingCardClient';

jest.mock('../actions', () => ({ generateScoutingCardAction: jest.fn() }));

afterEach(() => {
  jest.restoreAllMocks();
});

it('should not request a scouting card when the coach declines sharing', () => {
  const confirm = jest.spyOn(window, 'confirm').mockReturnValue(false);
  render(<ScoutingCardClient opponentTeamId="opp" opponentName="Hawks" priorGames={1} initialCard={null} />);
  fireEvent.click(screen.getByRole('button', { name: 'Generate card' }));
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining('pitch tendencies'));
  expect(generateScoutingCardAction).not.toHaveBeenCalled();
});

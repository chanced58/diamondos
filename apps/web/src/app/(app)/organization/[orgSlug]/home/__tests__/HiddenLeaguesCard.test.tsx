/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { HiddenLeaguesCard } from '../HiddenLeaguesCard';

const ORG_ID = '44444444-4444-4444-8444-444444444444';
const mockSetHidden = jest.fn();
const mockRefresh = jest.fn();

jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mockRefresh }) }));
jest.mock('../actions', () => ({
  setOrganizationLeagueHiddenAction: (...args: unknown[]) => mockSetHidden(...args),
}));

const leagues = [
  { id: 'a', name: 'Adult League', slug: 'adult', setupCompleted: true, hiddenOnHome: false },
  { id: 'b', name: 'Senior League', slug: null, setupCompleted: false, hiddenOnHome: false },
];

beforeEach(() => {
  jest.clearAllMocks();
});

describe('HiddenLeaguesCard', () => {
  it('should hide a league when its switch is turned off', async () => {
    mockSetHidden.mockResolvedValue(null);
    render(<HiddenLeaguesCard organizationId={ORG_ID} leagues={leagues} />);
    const toggle = screen.getByRole('checkbox', { name: 'Shown on home page: Adult League' }) as HTMLInputElement;
    expect(toggle.checked).toBe(true);
    fireEvent.click(toggle);
    await waitFor(() => expect(mockSetHidden).toHaveBeenCalledWith(ORG_ID, 'a', true));
    expect(toggle.checked).toBe(false);
  });

  it('should put the switch back and show the error when hiding fails', async () => {
    mockSetHidden.mockResolvedValue('Something went wrong. Please try again.');
    render(<HiddenLeaguesCard organizationId={ORG_ID} leagues={leagues} />);
    const toggle = screen.getByRole('checkbox', { name: 'Shown on home page: Adult League' }) as HTMLInputElement;
    fireEvent.click(toggle);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(toggle.checked).toBe(true);
  });

  it('should note a league that is not set up', () => {
    render(<HiddenLeaguesCard organizationId={ORG_ID} leagues={leagues} />);
    expect(screen.getByText('Not set up yet — no home page')).toBeTruthy();
  });
});

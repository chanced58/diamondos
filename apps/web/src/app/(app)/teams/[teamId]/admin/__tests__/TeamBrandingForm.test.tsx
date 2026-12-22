/** @jest-environment jsdom */
import { fireEvent, render, screen } from '@testing-library/react';
import { TeamBrandingForm } from '../TeamBrandingForm';

const TEAM = '22222222-2222-4222-8222-222222222222';
const mockUpload = jest.fn();
jest.mock('../branding-actions', () => ({ uploadTeamBrandingAction: (data: FormData) => mockUpload(data) }));

function renderForm(colors: { primary: string | null; secondary: string | null }) {
  render(
    <TeamBrandingForm
      teamId={TEAM}
      currentLogoUrl={null}
      currentMascot={null}
      currentPrimaryColor={colors.primary}
      currentSecondaryColor={colors.secondary}
    />,
  );
}

/** Saves the form and returns the fields it sent. */
async function save(): Promise<Record<string, unknown>> {
  fireEvent.click(screen.getByRole('button', { name: 'Save Branding' }));
  await screen.findByText(/Branding saved!/);
  return Object.fromEntries(mockUpload.mock.calls[mockUpload.mock.calls.length - 1][0].entries());
}

beforeEach(() => {
  jest.clearAllMocks();
  mockUpload.mockResolvedValue(null);
});

describe('TeamBrandingForm', () => {
  it('should send no colors when a team without any saves only a mascot', async () => {
    renderForm({ primary: null, secondary: null });
    fireEvent.change(screen.getByLabelText('Mascot'), { target: { value: 'Huskies' } });
    expect(await save()).toEqual({ teamId: TEAM, mascot: 'Huskies' });
  });

  it('should send both colors when one swatch changes, so the other is kept', async () => {
    renderForm({ primary: '#112233', secondary: '#445566' });
    fireEvent.change(screen.getByTitle('Primary color'), { target: { value: '#778899' } });
    expect(await save()).toMatchObject({ primaryColor: '#778899', secondaryColor: '#445566' });
  });
});

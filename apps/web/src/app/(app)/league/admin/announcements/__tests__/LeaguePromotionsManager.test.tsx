/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { LeaguePromotionsAdminView } from '@/lib/services/league-admin/league-promotions';
import { LeaguePromotionsManager } from '../LeaguePromotionsManager';

const L = '11111111-1111-4111-8111-111111111111';
const AD_ID = '22222222-2222-4222-8222-222222222222';
const ANN_ID = '33333333-3333-4333-8333-333333333333';

const mockRefresh = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mockRefresh }) }));

const mockActions = {
  saveLeagueAnnouncementAction: jest.fn(),
  deleteLeagueAnnouncementAction: jest.fn(),
  moveLeagueAnnouncementAction: jest.fn(),
  saveLeagueSponsorAdAction: jest.fn(),
  deleteLeagueSponsorAdAction: jest.fn(),
  moveLeagueSponsorAdAction: jest.fn(),
  setLeaguePromotionDisplayAction: jest.fn(),
};
jest.mock('../actions', () => ({
  saveLeagueAnnouncementAction: (...a: unknown[]) => mockActions.saveLeagueAnnouncementAction(...a),
  deleteLeagueAnnouncementAction: (...a: unknown[]) => mockActions.deleteLeagueAnnouncementAction(...a),
  moveLeagueAnnouncementAction: (...a: unknown[]) => mockActions.moveLeagueAnnouncementAction(...a),
  saveLeagueSponsorAdAction: (...a: unknown[]) => mockActions.saveLeagueSponsorAdAction(...a),
  deleteLeagueSponsorAdAction: (...a: unknown[]) => mockActions.deleteLeagueSponsorAdAction(...a),
  moveLeagueSponsorAdAction: (...a: unknown[]) => mockActions.moveLeagueSponsorAdAction(...a),
  setLeaguePromotionDisplayAction: (...a: unknown[]) => mockActions.setLeaguePromotionDisplayAction(...a),
}));

const confirmSpy = jest.spyOn(window, 'confirm');

function view(overrides: Partial<LeaguePromotionsAdminView> = {}): LeaguePromotionsAdminView {
  return {
    allowed: true,
    announcementsDisplay: 'constant',
    sponsorAdsDisplay: 'slideshow',
    announcements: [
      {
        id: ANN_ID, title: 'Registration opens', body: 'Sign up', imagePath: null, imageUrl: null,
        linkUrl: null, endsAt: '2020-01-01T00:00:00.000Z', timeZone: 'UTC', sortOrder: 0, updatedAt: 'ann-v1',
      },
    ],
    sponsorAds: [
      {
        id: AD_ID, sponsorName: "Joe's Pizza", imagePath: `${L}/ads/a.png`, imageUrl: 'https://cdn.test/a.png',
        linkUrl: 'https://joes.test', startsAt: '2026-04-01T07:00:00.000Z', endsAt: '2099-07-01T07:00:00.000Z',
        timeZone: 'America/Los_Angeles', sortOrder: 0, updatedAt: 'ad-v1',
      },
    ],
    ...overrides,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  confirmSpy.mockReturnValue(true);
  for (const action of Object.values(mockActions)) action.mockResolvedValue(null);
});

describe('LeaguePromotionsManager', () => {
  it("should show each item's status", () => {
    render(<LeaguePromotionsManager leagueId={L} initial={view()} />);
    const announcements = screen.getByRole('region', { name: 'Announcements' });
    const ads = screen.getByRole('region', { name: 'Sponsor ads' });
    expect(within(announcements).getByText('Ended')).toBeTruthy();
    expect(within(ads).getByText('Showing')).toBeTruthy();
  });

  it('should save the display choice when changed', async () => {
    render(<LeaguePromotionsManager leagueId={L} initial={view()} />);
    const ads = screen.getByRole('region', { name: 'Sponsor ads' });
    fireEvent.click(within(ads).getByLabelText('Hidden'));
    await waitFor(() => expect(mockActions.setLeaguePromotionDisplayAction).toHaveBeenCalledWith(L, 'sponsorAds', 'hidden'));
    await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
  });

  it('should keep the entered zone when dates are untouched', async () => {
    render(<LeaguePromotionsManager leagueId={L} initial={view()} />);
    fireEvent.click(screen.getByRole('button', { name: "Edit Joe's Pizza" }));
    expect((screen.getByLabelText('Start date') as HTMLInputElement).value).toBe('2026-04-01');
    expect((screen.getByLabelText('End date') as HTMLInputElement).value).toBe('2099-06-30');
    fireEvent.click(screen.getByRole('button', { name: 'Save sponsor ad' }));
    await waitFor(() =>
      expect(mockActions.saveLeagueSponsorAdAction).toHaveBeenCalledWith({
        leagueId: L,
        id: AD_ID,
        sponsorName: "Joe's Pizza",
        imagePath: `${L}/ads/a.png`,
        linkUrl: 'https://joes.test',
        startsOn: '2026-04-01',
        endsOn: '2099-06-30',
        timeZone: 'America/Los_Angeles',
        expectedUpdatedAt: 'ad-v1',
      }),
    );
  });

  it("should use the editor's zone once a date changes", async () => {
    const browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    render(<LeaguePromotionsManager leagueId={L} initial={view()} />);
    fireEvent.click(screen.getByRole('button', { name: "Edit Joe's Pizza" }));
    fireEvent.change(screen.getByLabelText('End date'), { target: { value: '2099-08-31' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save sponsor ad' }));
    await waitFor(() =>
      expect(mockActions.saveLeagueSponsorAdAction).toHaveBeenCalledWith(
        expect.objectContaining({ endsOn: '2099-08-31', timeZone: browserZone }),
      ),
    );
  });

  it('should upload a picked photo and save its path with a new announcement', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ path: `${L}/announcements/p.png`, publicUrl: 'https://cdn.test/p.png' }),
    });
    global.fetch = fetchMock as unknown as typeof fetch;
    render(<LeaguePromotionsManager leagueId={L} initial={view()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add announcement' }));
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Tryouts' } });
    fireEvent.change(screen.getByLabelText('Photo'), {
      target: { files: [new File([new Uint8Array(4)], 'p.png', { type: 'image/png' })] },
    });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/league/media', expect.objectContaining({ method: 'POST' })));
    await screen.findByAltText('Photo preview');
    fireEvent.click(screen.getByRole('button', { name: 'Save announcement' }));
    await waitFor(() =>
      expect(mockActions.saveLeagueAnnouncementAction).toHaveBeenCalledWith(
        expect.objectContaining({ leagueId: L, title: 'Tryouts', imagePath: `${L}/announcements/p.png`, endsOn: null }),
      ),
    );
  });

  it('should put the display choice back when the request fails', async () => {
    mockActions.setLeaguePromotionDisplayAction.mockRejectedValue(new Error('network'));
    render(<LeaguePromotionsManager leagueId={L} initial={view()} />);
    const ads = screen.getByRole('region', { name: 'Sponsor ads' });
    fireEvent.click(within(ads).getByLabelText('Hidden'));
    await screen.findByRole('alert');
    expect((within(ads).getByLabelText('Slideshow') as HTMLInputElement).checked).toBe(true);
  });

  it('should follow the saved display choice when the page refreshes', () => {
    const { rerender } = render(<LeaguePromotionsManager leagueId={L} initial={view()} />);
    rerender(<LeaguePromotionsManager leagueId={L} initial={view({ sponsorAdsDisplay: 'hidden' })} />);
    const ads = screen.getByRole('region', { name: 'Sponsor ads' });
    expect((within(ads).getByLabelText('Hidden') as HTMLInputElement).checked).toBe(true);
  });

  it('should not save while a photo is still uploading', async () => {
    let finishUpload: (value: unknown) => void = () => undefined;
    global.fetch = jest.fn().mockReturnValue(new Promise((resolve) => { finishUpload = resolve; })) as unknown as typeof fetch;
    render(<LeaguePromotionsManager leagueId={L} initial={view()} />);
    fireEvent.click(screen.getByRole('button', { name: "Edit Joe's Pizza" }));
    fireEvent.change(screen.getByLabelText('Photo'), {
      target: { files: [new File([new Uint8Array(4)], 'b.png', { type: 'image/png' })] },
    });
    const save = screen.getByRole('button', { name: 'Save sponsor ad' }) as HTMLButtonElement;
    await waitFor(() => expect(save.disabled).toBe(true));
    finishUpload({ ok: true, json: async () => ({ path: `${L}/ads/b.png`, publicUrl: 'https://cdn.test/b.png' }) });
    await waitFor(() => expect(save.disabled).toBe(false));
  });

  it('should not let a save in flight be cancelled', async () => {
    let finishSave: (value: string | null) => void = () => undefined;
    mockActions.saveLeagueSponsorAdAction.mockReturnValue(new Promise((resolve) => { finishSave = resolve; }));
    render(<LeaguePromotionsManager leagueId={L} initial={view()} />);
    fireEvent.click(screen.getByRole('button', { name: "Edit Joe's Pizza" }));
    fireEvent.click(screen.getByRole('button', { name: 'Save sponsor ad' }));
    await waitFor(() => expect((screen.getByRole('button', { name: 'Cancel' }) as HTMLButtonElement).disabled).toBe(true));
    finishSave(null);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull());
  });

  it('should confirm before deleting', async () => {
    render(<LeaguePromotionsManager leagueId={L} initial={view()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Delete Registration opens' }));
    expect(confirmSpy).toHaveBeenCalledWith('Delete "Registration opens"? This can\'t be undone.');
    await waitFor(() => expect(mockActions.deleteLeagueAnnouncementAction).toHaveBeenCalledWith(L, ANN_ID));
  });

  it('should disable everything and explain when the plan lapsed', () => {
    render(<LeaguePromotionsManager leagueId={L} initial={view({ allowed: false })} />);
    expect(
      screen.getByText(
        "Your league's plan doesn't include announcements and sponsor ads, so they're hidden from the league page.",
      ),
    ).toBeTruthy();
    for (const button of screen.getAllByRole('button')) expect((button as HTMLButtonElement).disabled).toBe(true);
    for (const radio of screen.getAllByRole('radio')) expect((radio as HTMLInputElement).disabled).toBe(true);
  });

  it("should show the action's error message", async () => {
    mockActions.deleteLeagueSponsorAdAction.mockResolvedValue('Something went wrong. Please try again.');
    render(<LeaguePromotionsManager leagueId={L} initial={view()} />);
    fireEvent.click(screen.getByRole('button', { name: "Delete Joe's Pizza" }));
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Something went wrong. Please try again.');
  });
});

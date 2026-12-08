/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { PromotionsAdminView } from '@/lib/services/promotions/promotion-core';
import { PromotionsManager, type PromotionActions } from '../PromotionsManager';

const ORG_ID = '44444444-4444-4444-8444-444444444444';
const LEAGUE_ID = '11111111-1111-4111-8111-111111111111';
const ANN_ID = '33333333-3333-4333-8333-333333333333';

jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: jest.fn() }) }));

function actions(): jest.Mocked<PromotionActions> {
  return {
    saveAnnouncement: jest.fn().mockResolvedValue(null),
    saveSponsorAd: jest.fn().mockResolvedValue(null),
    deleteItem: jest.fn().mockResolvedValue(null),
    moveItem: jest.fn().mockResolvedValue(null),
    setDisplay: jest.fn().mockResolvedValue(null),
  };
}

function view(flagged: boolean | undefined): PromotionsAdminView {
  return {
    allowed: true,
    announcementsDisplay: 'constant',
    sponsorAdsDisplay: 'constant',
    announcements: [
      {
        id: ANN_ID, title: 'Opening day', body: '', imagePath: null, imageUrl: null, linkUrl: null,
        endsAt: null, timeZone: 'UTC', sortOrder: 0, updatedAt: 'v1',
        ...(flagged === undefined ? {} : { showOnLeagueHomes: flagged }),
      },
    ],
    sponsorAds: [],
  };
}

describe('PromotionsManager for an organization', () => {
  it('should send the league pages choice with a new announcement', async () => {
    const acts = actions();
    render(<PromotionsManager owner={{ kind: 'organization', id: ORG_ID }} initial={view(false)} actions={acts} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add announcement' }));
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Tryouts' } });
    fireEvent.click(screen.getByLabelText('Also show on league home pages'));
    fireEvent.click(screen.getByRole('button', { name: 'Save announcement' }));
    await waitFor(() =>
      expect(acts.saveAnnouncement).toHaveBeenCalledWith(expect.objectContaining({ title: 'Tryouts', showOnLeagueHomes: true })),
    );
  });

  it('should keep an item’s league pages choice when editing it', async () => {
    const acts = actions();
    render(<PromotionsManager owner={{ kind: 'organization', id: ORG_ID }} initial={view(true)} actions={acts} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Opening day' }));
    expect((screen.getByLabelText('Also show on league home pages') as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Save announcement' }));
    await waitFor(() =>
      expect(acts.saveAnnouncement).toHaveBeenCalledWith(expect.objectContaining({ id: ANN_ID, showOnLeagueHomes: true })),
    );
  });

  it('should tag an item shown on league pages', () => {
    render(<PromotionsManager owner={{ kind: 'organization', id: ORG_ID }} initial={view(true)} actions={actions()} />);
    expect(screen.getByText('On league pages')).toBeTruthy();
  });

  it('should upload photos for the organization', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ path: `organizations/${ORG_ID}/announcements/p.png`, publicUrl: 'https://cdn.test/p.png' }),
    });
    global.fetch = fetchMock as unknown as typeof fetch;
    render(<PromotionsManager owner={{ kind: 'organization', id: ORG_ID }} initial={view(false)} actions={actions()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add announcement' }));
    fireEvent.change(screen.getByLabelText('Photo'), {
      target: { files: [new File([new Uint8Array(4)], 'p.png', { type: 'image/png' })] },
    });
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const body = fetchMock.mock.calls[0][1].body as FormData;
    expect(body.get('organizationId')).toBe(ORG_ID);
    expect(body.get('leagueId')).toBeNull();
  });
});

describe('PromotionsManager editing while the page refreshes', () => {
  it('should save with the version the form was opened with, not a newer one a refresh brought', async () => {
    const acts = actions();
    const owner = { kind: 'organization' as const, id: ORG_ID };
    const { rerender } = render(<PromotionsManager owner={owner} initial={view(false)} actions={acts} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Opening day' }));
    const refreshed = view(false);
    refreshed.announcements[0] = { ...refreshed.announcements[0], updatedAt: 'v2', title: 'Changed elsewhere' };
    rerender(<PromotionsManager owner={owner} initial={refreshed} actions={acts} />);
    fireEvent.click(screen.getByRole('button', { name: 'Save announcement' }));
    await waitFor(() =>
      expect(acts.saveAnnouncement).toHaveBeenCalledWith(expect.objectContaining({ id: ANN_ID, expectedUpdatedAt: 'v1', title: 'Opening day' })),
    );
  });

  it('should keep a sponsor ad edit on the version it was opened with', async () => {
    const acts = actions();
    const owner = { kind: 'organization' as const, id: ORG_ID };
    const ad = {
      id: 'ad-1', sponsorName: 'Acme', imagePath: `organizations/${ORG_ID}/ads/a.png`, imageUrl: 'https://cdn.test/a.png',
      linkUrl: null, startsAt: null, endsAt: null, timeZone: 'UTC', sortOrder: 0, updatedAt: 'ad-v1', showOnLeagueHomes: false,
    };
    const { rerender } = render(<PromotionsManager owner={owner} initial={{ ...view(false), sponsorAds: [ad] }} actions={acts} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Acme' }));
    rerender(<PromotionsManager owner={owner} initial={{ ...view(false), sponsorAds: [{ ...ad, updatedAt: 'ad-v2' }] }} actions={acts} />);
    fireEvent.click(screen.getByRole('button', { name: 'Save sponsor ad' }));
    await waitFor(() => expect(acts.saveSponsorAd).toHaveBeenCalledWith(expect.objectContaining({ id: 'ad-1', expectedUpdatedAt: 'ad-v1' })));
  });

  it('should keep the entered zone for untouched dates when a refresh changes the row', async () => {
    const acts = actions();
    const owner = { kind: 'organization' as const, id: ORG_ID };
    const ad = {
      id: 'ad-1', sponsorName: 'Acme', imagePath: `organizations/${ORG_ID}/ads/a.png`, imageUrl: 'https://cdn.test/a.png',
      linkUrl: null, startsAt: '2026-04-01T07:00:00.000Z', endsAt: '2099-07-01T07:00:00.000Z', timeZone: 'America/Los_Angeles',
      sortOrder: 0, updatedAt: 'ad-v1', showOnLeagueHomes: false,
    };
    const { rerender } = render(<PromotionsManager owner={owner} initial={{ ...view(false), sponsorAds: [ad] }} actions={acts} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Acme' }));
    const changed = { ...ad, endsAt: '2099-09-01T00:00:00.000Z', timeZone: 'Asia/Tokyo', updatedAt: 'ad-v2' };
    rerender(<PromotionsManager owner={owner} initial={{ ...view(false), sponsorAds: [changed] }} actions={acts} />);
    fireEvent.click(screen.getByRole('button', { name: 'Save sponsor ad' }));
    await waitFor(() =>
      expect(acts.saveSponsorAd).toHaveBeenCalledWith(
        expect.objectContaining({ startsOn: '2026-04-01', endsOn: '2099-06-30', timeZone: 'America/Los_Angeles' }),
      ),
    );
  });
});

describe('PromotionsManager for a league', () => {
  it('should offer no league pages choice and send none', async () => {
    const acts = actions();
    render(<PromotionsManager owner={{ kind: 'league', id: LEAGUE_ID }} initial={view(undefined)} actions={acts} />);
    expect(screen.queryByText('On league pages')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Add announcement' }));
    expect(screen.queryByLabelText('Also show on league home pages')).toBeNull();
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Tryouts' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save announcement' }));
    await waitFor(() => expect(acts.saveAnnouncement).toHaveBeenCalled());
    expect(acts.saveAnnouncement.mock.calls[0][0]).not.toHaveProperty('showOnLeagueHomes');
  });
});

import { DEFAULT_TIER_FEATURES, SubscriptionTier } from '@baseball/shared';
import {
  authorizePromotionWrite,
  listLeaguePromotions,
  ownsMediaPath,
  setLeaguePromotionDisplay,
} from '../league-promotions';
import { promotionFakeDb } from './promotion-fake-db';

jest.mock('../authorize', () => ({ authorizeLeagueStaff: jest.fn() }));
jest.mock('@/lib/features/effective-features', () => ({ loadLeagueFeatures: jest.fn() }));
jest.mock('@/lib/errors/report-error', () => ({ reportError: jest.fn() }));

const { authorizeLeagueStaff } = jest.requireMock('../authorize') as { authorizeLeagueStaff: jest.Mock };
const { loadLeagueFeatures } = jest.requireMock('@/lib/features/effective-features') as { loadLeagueFeatures: jest.Mock };

const LEAGUE_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_LEAGUE = '22222222-2222-4222-8222-222222222222';
const ITEM_ID = '33333333-3333-4333-8333-333333333333';

const adminAccess = { ok: true, data: { league: { id: LEAGUE_ID, name: 'L' }, role: 'league_admin', isLeagueAdmin: true } };

beforeEach(() => {
  authorizeLeagueStaff.mockReset().mockResolvedValue(adminAccess);
  loadLeagueFeatures.mockReset().mockResolvedValue(DEFAULT_TIER_FEATURES['pro' as SubscriptionTier]);
});

describe('authorizePromotionWrite', () => {
  it('should ask for a league admin or a platform admin', async () => {
    const { db } = promotionFakeDb({});
    await authorizePromotionWrite(db, 'actor', LEAGUE_ID);
    expect(authorizeLeagueStaff).toHaveBeenCalledWith(db, 'actor', LEAGUE_ID, expect.objectContaining({
      requireAdmin: true,
      allowPlatformAdmin: true,
      forbiddenMessage: 'Only league admins can manage announcements and sponsor ads.',
    }));
  });

  it('should refuse a league manager', async () => {
    authorizeLeagueStaff.mockResolvedValue({ ok: false, code: 'forbidden', error: 'Only league admins can manage announcements and sponsor ads.' });
    const { db } = promotionFakeDb({});
    expect(await authorizePromotionWrite(db, 'mgr', LEAGUE_ID)).toMatchObject({ ok: false, code: 'forbidden' });
  });

  it('should refuse a platform admin when the league plan lacks league management', async () => {
    authorizeLeagueStaff.mockResolvedValue({ ok: true, data: { league: { id: LEAGUE_ID, name: 'L' }, role: 'platform_admin', isLeagueAdmin: true } });
    loadLeagueFeatures.mockResolvedValue(DEFAULT_TIER_FEATURES['starter' as SubscriptionTier]);
    const { db } = promotionFakeDb({});
    expect(await authorizePromotionWrite(db, 'pa', LEAGUE_ID)).toEqual({
      ok: false,
      code: 'forbidden',
      error: 'Announcements and sponsor ads need a plan with league management.',
    });
  });

  it('should let a platform admin through on a league-management plan', async () => {
    authorizeLeagueStaff.mockResolvedValue({ ok: true, data: { league: { id: LEAGUE_ID, name: 'L' }, role: 'platform_admin', isLeagueAdmin: true } });
    const { db } = promotionFakeDb({});
    expect(await authorizePromotionWrite(db, 'pa', LEAGUE_ID)).toMatchObject({ ok: true });
  });
});

describe('ownsMediaPath', () => {
  const file = '0b6c7c8e-1d2f-4a3b-9c4d-5e6f7a8b9c0d.webp';

  it("should accept a photo in the league's folder for its kind", () => {
    expect(ownsMediaPath(LEAGUE_ID, 'sponsorAds', `${LEAGUE_ID}/ads/${file}`)).toBe(true);
    expect(ownsMediaPath(LEAGUE_ID, 'announcements', `${LEAGUE_ID}/announcements/${file}`)).toBe(true);
  });

  it("should refuse another league's photo", () => {
    expect(ownsMediaPath(LEAGUE_ID, 'sponsorAds', `${OTHER_LEAGUE}/ads/${file}`)).toBe(false);
  });

  it("should refuse the other kind's folder", () => {
    expect(ownsMediaPath(LEAGUE_ID, 'sponsorAds', `${LEAGUE_ID}/announcements/${file}`)).toBe(false);
  });

  it('should refuse a path that climbs out of the folder', () => {
    expect(ownsMediaPath(LEAGUE_ID, 'sponsorAds', `${LEAGUE_ID}/ads/../../${OTHER_LEAGUE}/ads/${file}`)).toBe(false);
    expect(ownsMediaPath(LEAGUE_ID, 'sponsorAds', `${LEAGUE_ID}/ads/sub/${file}`)).toBe(false);
  });
});

describe('setLeaguePromotionDisplay', () => {
  it('should save the display choice for one kind only', async () => {
    const fake = promotionFakeDb({ leagues: [{ id: LEAGUE_ID, announcements_display: 'constant', sponsor_ads_display: 'constant' }] });
    const result = await setLeaguePromotionDisplay(fake.db, 'actor', { leagueId: LEAGUE_ID, kind: 'sponsorAds', display: 'slideshow' });
    expect(result).toEqual({ ok: true, data: { kind: 'sponsorAds', display: 'slideshow' } });
    expect(fake.tables.leagues[0]).toEqual({ id: LEAGUE_ID, announcements_display: 'constant', sponsor_ads_display: 'slideshow' });
  });

  it('should refuse without the plan', async () => {
    loadLeagueFeatures.mockResolvedValue(DEFAULT_TIER_FEATURES['free' as SubscriptionTier]);
    const fake = promotionFakeDb({ leagues: [{ id: LEAGUE_ID, announcements_display: 'constant' }] });
    const result = await setLeaguePromotionDisplay(fake.db, 'actor', { leagueId: LEAGUE_ID, kind: 'announcements', display: 'hidden' });
    expect(result).toMatchObject({ ok: false, code: 'forbidden' });
    expect(fake.tables.leagues[0].announcements_display).toBe('constant');
  });

  it('should answer failed when the save fails', async () => {
    const fake = promotionFakeDb({ leagues: [] }, { failTable: 'leagues' });
    const result = await setLeaguePromotionDisplay(fake.db, 'actor', { leagueId: LEAGUE_ID, kind: 'announcements', display: 'hidden' });
    expect(result).toMatchObject({ ok: false, code: 'failed' });
  });
});

describe('listLeaguePromotions', () => {
  const tables = () => ({
    leagues: [{ id: LEAGUE_ID, announcements_display: 'slideshow', sponsor_ads_display: 'hidden' }],
    league_announcements: [
      { id: ITEM_ID, league_id: LEAGUE_ID, title: 'T', body: 'B', image_path: null, link_url: null, ends_at: null, time_zone: 'UTC', sort_order: 0, updated_at: 'v1' },
    ],
    league_sponsor_ads: [
      {
        id: 'ad-1', league_id: LEAGUE_ID, sponsor_name: 'Joe', image_path: `${LEAGUE_ID}/ads/a.png`, link_url: null,
        starts_at: null, ends_at: '2020-01-01T00:00:00.000Z', time_zone: 'UTC', sort_order: 0, updated_at: 'v2',
      },
    ],
  });

  it('should list every item, ended ones included, with the display choices', async () => {
    const fake = promotionFakeDb(tables());
    const result = await listLeaguePromotions(fake.db, 'actor', { leagueId: LEAGUE_ID });
    expect(result).toEqual({
      ok: true,
      data: {
        allowed: true,
        announcementsDisplay: 'slideshow',
        sponsorAdsDisplay: 'hidden',
        announcements: [
          { id: ITEM_ID, title: 'T', body: 'B', imagePath: null, imageUrl: null, linkUrl: null, endsAt: null, timeZone: 'UTC', sortOrder: 0, updatedAt: 'v1' },
        ],
        sponsorAds: [
          {
            id: 'ad-1', sponsorName: 'Joe', imagePath: `${LEAGUE_ID}/ads/a.png`,
            imageUrl: `https://cdn.test/league-media/${LEAGUE_ID}/ads/a.png`, linkUrl: null,
            startsAt: null, endsAt: '2020-01-01T00:00:00.000Z', timeZone: 'UTC', sortOrder: 0, updatedAt: 'v2',
          },
        ],
      },
    });
  });

  it('should list read-only with allowed false when the plan lapsed', async () => {
    loadLeagueFeatures.mockResolvedValue(DEFAULT_TIER_FEATURES['starter' as SubscriptionTier]);
    const fake = promotionFakeDb(tables());
    const result = await listLeaguePromotions(fake.db, 'actor', { leagueId: LEAGUE_ID });
    expect(result).toMatchObject({ ok: true, data: { allowed: false } });
  });

  it("should pass on the admin check's refusal", async () => {
    authorizeLeagueStaff.mockResolvedValue({ ok: false, code: 'not_found', error: 'League not found.' });
    const fake = promotionFakeDb(tables());
    expect(await listLeaguePromotions(fake.db, 'actor', { leagueId: LEAGUE_ID })).toMatchObject({ ok: false, code: 'not_found' });
  });
});

import { DEFAULT_TIER_FEATURES, SubscriptionTier } from '@baseball/shared';
import {
  deleteOrganizationAnnouncement,
  deleteOrganizationSponsorAd,
  listOrganizationPromotions,
  moveOrganizationAnnouncement,
  saveOrganizationAnnouncement,
  saveOrganizationSponsorAd,
  setOrganizationPromotionDisplay,
} from '../organization-promotions';
import { promotionFakeDb, type Row } from '../../league-admin/__tests__/promotion-fake-db';

jest.mock('../authorize', () => ({ authorizeOrganizationAdmin: jest.fn() }));
jest.mock('@/lib/features/effective-features', () => ({ loadLeagueFeatures: jest.fn(), loadOrganizationFeatures: jest.fn() }));
jest.mock('@/lib/errors/report-error', () => ({ reportError: jest.fn() }));

const { authorizeOrganizationAdmin } = jest.requireMock('../authorize') as { authorizeOrganizationAdmin: jest.Mock };
const { loadOrganizationFeatures } = jest.requireMock('@/lib/features/effective-features') as { loadOrganizationFeatures: jest.Mock };

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_ORG = '22222222-2222-4222-8222-222222222222';
const LEAGUE_ID = '33333333-3333-4333-8333-333333333333';
const FILE = '0b6c7c8e-1d2f-4a3b-9c4d-5e6f7a8b9c0d.png';
const PHOTO = `organizations/${ORG_ID}/announcements/${FILE}`;
const AD_PHOTO = `organizations/${ORG_ID}/ads/${FILE}`;
const VERSION = '2027-01-01T00:00:00.123456+00:00';
const id = (n: number) => `aaaaaaaa-aaaa-4aaa-8aaa-${String(n).padStart(12, '0')}`;

const announcementInput = (overrides: Record<string, unknown> = {}) => ({
  organizationId: ORG_ID,
  title: 'Registration opens',
  body: 'Sign up by Jan 5',
  imagePath: null,
  linkUrl: 'https://example.test/register',
  endsOn: '2027-01-05',
  timeZone: 'America/Chicago',
  ...overrides,
});

const adInput = (overrides: Record<string, unknown> = {}) => ({
  organizationId: ORG_ID,
  sponsorName: 'Acme',
  imagePath: AD_PHOTO,
  linkUrl: null,
  startsOn: null,
  endsOn: null,
  timeZone: 'America/Chicago',
  ...overrides,
});

const announcementRow = (n: number, overrides: Row = {}): Row => ({
  id: id(n), organization_id: ORG_ID, title: `A${n}`, body: '', image_path: null, link_url: null,
  ends_at: null, time_zone: 'UTC', sort_order: n, show_on_league_homes: false, updated_at: VERSION, ...overrides,
});

const adRow = (n: number, overrides: Row = {}): Row => ({
  id: id(n), organization_id: ORG_ID, sponsor_name: `S${n}`, image_path: AD_PHOTO, link_url: null,
  starts_at: null, ends_at: null, time_zone: 'UTC', sort_order: n, show_on_league_homes: false, updated_at: VERSION, ...overrides,
});

const organization = (overrides: Row = {}): Row => ({
  id: ORG_ID, auto_created: false, announcements_display: 'constant', sponsor_ads_display: 'constant', ...overrides,
});

function fakeWith(tables: Record<string, Row[]>, options?: Parameters<typeof promotionFakeDb>[1]) {
  return promotionFakeDb({ organizations: [organization()], ...tables }, options);
}

beforeEach(() => {
  authorizeOrganizationAdmin
    .mockReset()
    .mockResolvedValue({ ok: true, data: { organization: { id: ORG_ID, name: 'Valley', slug: 'valley' } } });
  loadOrganizationFeatures.mockReset().mockResolvedValue(DEFAULT_TIER_FEATURES['all_star' as SubscriptionTier]);
});

describe('saveOrganizationAnnouncement', () => {
  it('should add it through the locked database function, flagged for league pages when asked', async () => {
    const fake = fakeWith({ organization_announcements: [] }, { rpcResult: { data: 'new-id', error: null } });
    const result = await saveOrganizationAnnouncement(fake.db, 'actor', announcementInput({ showOnLeagueHomes: true }));
    expect(result).toEqual({ ok: true, data: { id: 'new-id' } });
    expect(fake.rpcCalls).toEqual([
      [
        'insert_organization_promotion',
        {
          p_kind: 'announcements',
          p_organization_id: ORG_ID,
          p_fields: {
            title: 'Registration opens',
            body: 'Sign up by Jan 5',
            image_path: null,
            link_url: 'https://example.test/register',
            ends_at: '2027-01-06T06:00:00.000Z',
            time_zone: 'America/Chicago',
            show_on_league_homes: true,
          },
          p_max: 20,
          p_actor: 'actor',
        },
      ],
    ]);
    expect(fake.tables.organization_announcements).toHaveLength(0);
  });

  it('should refuse an announcement past the limit the database reports', async () => {
    const fake = fakeWith(
      { organization_announcements: [] },
      { rpcResult: { data: null, error: { message: 'limit', hint: 'promotion_limit_reached' } } },
    );
    const result = await saveOrganizationAnnouncement(fake.db, 'actor', announcementInput());
    expect(result).toEqual({
      ok: false,
      code: 'conflict',
      error: 'An organization can have at most 20 announcements. Delete one first.',
    });
  });

  it('should answer a generic failure when the add fails otherwise', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const fake = fakeWith({ organization_announcements: [] }, { rpcResult: { data: null, error: { message: 'boom' } } });
    expect(await saveOrganizationAnnouncement(fake.db, 'actor', announcementInput())).toMatchObject({ ok: false, code: 'failed' });
  });

  it.each([
    ['a league folder', `${LEAGUE_ID}/announcements/${FILE}`],
    ['another organization', `organizations/${OTHER_ORG}/announcements/${FILE}`],
    ['the ads folder', `organizations/${ORG_ID}/ads/${FILE}`],
  ])('should refuse a photo from %s', async (_label, imagePath) => {
    const fake = fakeWith({ organization_announcements: [] });
    const result = await saveOrganizationAnnouncement(fake.db, 'actor', announcementInput({ imagePath }));
    expect(result).toEqual({ ok: false, code: 'invalid', error: "That photo doesn't belong to this organization." });
    expect(fake.tables.organization_announcements).toHaveLength(0);
  });

  it('should accept a photo in its own folder', async () => {
    const fake = fakeWith({ organization_announcements: [] }, { rpcResult: { data: 'new-id', error: null } });
    const result = await saveOrganizationAnnouncement(fake.db, 'actor', announcementInput({ imagePath: PHOTO }));
    expect(result).toMatchObject({ ok: true });
    expect(fake.rpcCalls[0][1]).toMatchObject({ p_fields: { image_path: PHOTO } });
  });

  it('should refuse a stale edit and change nothing', async () => {
    const fake = fakeWith({ organization_announcements: [announcementRow(1, { updated_at: 'newer' })] });
    const result = await saveOrganizationAnnouncement(
      fake.db,
      'actor',
      announcementInput({ id: id(1), expectedUpdatedAt: VERSION, title: 'Changed' }),
    );
    expect(result).toMatchObject({ ok: false, code: 'conflict' });
    expect(fake.tables.organization_announcements[0]).toMatchObject({ title: 'A1' });
  });

  it('should save the league pages choice on an edit', async () => {
    const fake = fakeWith({ organization_announcements: [announcementRow(1, { show_on_league_homes: true })] });
    const result = await saveOrganizationAnnouncement(
      fake.db,
      'actor',
      announcementInput({ id: id(1), expectedUpdatedAt: VERSION, showOnLeagueHomes: false }),
    );
    expect(result).toEqual({ ok: true, data: { id: id(1) } });
    expect(fake.tables.organization_announcements[0]).toMatchObject({ show_on_league_homes: false, title: 'Registration opens' });
  });
});

describe('organization promotion access', () => {
  it('should refuse an automatic organization, even for a platform admin', async () => {
    const fake = promotionFakeDb({ organizations: [organization({ auto_created: true })], organization_announcements: [] });
    const result = await saveOrganizationAnnouncement(fake.db, 'platform-admin', announcementInput());
    expect(result).toEqual({
      ok: false,
      code: 'conflict',
      error: 'A home page needs an organization with two or more leagues.',
    });
    expect(authorizeOrganizationAdmin).toHaveBeenCalledWith(fake.db, 'platform-admin', ORG_ID, { allowPlatformAdmin: true });
    expect(fake.tables.organization_announcements).toHaveLength(0);
  });

  it('should refuse without a plan that has league management', async () => {
    loadOrganizationFeatures.mockResolvedValue(DEFAULT_TIER_FEATURES['pro' as SubscriptionTier]);
    const fake = fakeWith({ organization_announcements: [] });
    const result = await saveOrganizationAnnouncement(fake.db, 'actor', announcementInput());
    expect(result).toEqual({
      ok: false,
      code: 'forbidden',
      error: 'Announcements and sponsor ads need a plan with league management.',
    });
  });

  it('should pass on what the authorizer answers for someone with no seat', async () => {
    authorizeOrganizationAdmin.mockResolvedValue({ ok: false, code: 'not_found', error: 'Organization not found.' });
    const fake = fakeWith({ organization_announcements: [] });
    expect(await saveOrganizationAnnouncement(fake.db, 'stranger', announcementInput())).toEqual({
      ok: false,
      code: 'not_found',
      error: 'Organization not found.',
    });
  });
});

describe('saveOrganizationSponsorAd', () => {
  it('should refuse an ad past the limit the database reports', async () => {
    const fake = fakeWith(
      { organization_sponsor_ads: [] },
      { rpcResult: { data: null, error: { message: 'limit', hint: 'promotion_limit_reached' } } },
    );
    const result = await saveOrganizationSponsorAd(fake.db, 'actor', adInput());
    expect(result).toEqual({
      ok: false,
      code: 'conflict',
      error: 'An organization can have at most 30 sponsor ads. Delete one first.',
    });
  });

  it('should refuse a league photo', async () => {
    const fake = fakeWith({ organization_sponsor_ads: [] });
    const result = await saveOrganizationSponsorAd(fake.db, 'actor', adInput({ imagePath: `${LEAGUE_ID}/ads/${FILE}` }));
    expect(result).toEqual({ ok: false, code: 'invalid', error: "That photo doesn't belong to this organization." });
  });

  it('should create an ad with its flag through the locked database function', async () => {
    const fake = fakeWith({ organization_sponsor_ads: [] }, { rpcResult: { data: 'ad-id', error: null } });
    expect(await saveOrganizationSponsorAd(fake.db, 'actor', adInput({ showOnLeagueHomes: true }))).toEqual({ ok: true, data: { id: 'ad-id' } });
    expect(fake.rpcCalls[0]).toEqual([
      'insert_organization_promotion',
      expect.objectContaining({
        p_kind: 'sponsorAds',
        p_organization_id: ORG_ID,
        p_fields: expect.objectContaining({ sponsor_name: 'Acme', image_path: AD_PHOTO, show_on_league_homes: true }),
        p_max: 30,
      }),
    ]);
  });
});

describe('delete and move', () => {
  it('should delete an announcement and its photo', async () => {
    const fake = fakeWith({ organization_announcements: [announcementRow(1, { image_path: PHOTO })] });
    const result = await deleteOrganizationAnnouncement(fake.db, 'actor', { organizationId: ORG_ID, id: id(1) });
    expect(result).toEqual({ ok: true, data: { id: id(1) } });
    expect(fake.tables.organization_announcements).toHaveLength(0);
    expect(fake.removed).toEqual([[PHOTO]]);
  });

  it("should answer not found for another organization's ad", async () => {
    const fake = fakeWith({ organization_sponsor_ads: [adRow(1, { organization_id: OTHER_ORG })] });
    const result = await deleteOrganizationSponsorAd(fake.db, 'actor', { organizationId: ORG_ID, id: id(1) });
    expect(result).toEqual({ ok: false, code: 'not_found', error: 'Sponsor ad not found.' });
    expect(fake.tables.organization_sponsor_ads).toHaveLength(1);
  });

  it('should move through the organization move function', async () => {
    const fake = fakeWith({ organization_announcements: [announcementRow(1)] });
    const result = await moveOrganizationAnnouncement(fake.db, 'actor', { organizationId: ORG_ID, id: id(1), direction: 'up' });
    expect(result).toEqual({ ok: true, data: { id: id(1) } });
    expect(fake.rpcCalls).toEqual([
      ['move_organization_promotion', { p_kind: 'announcements', p_organization_id: ORG_ID, p_id: id(1), p_direction: 'up' }],
    ]);
  });
});

describe('displays and the admin list', () => {
  it('should write the organization display column', async () => {
    const fake = fakeWith({});
    const result = await setOrganizationPromotionDisplay(fake.db, 'actor', {
      organizationId: ORG_ID,
      kind: 'sponsorAds',
      display: 'slideshow',
    });
    expect(result).toEqual({ ok: true, data: { kind: 'sponsorAds', display: 'slideshow' } });
    expect(fake.tables.organizations[0]).toMatchObject({ sponsor_ads_display: 'slideshow', announcements_display: 'constant' });
  });

  it('should list items with their league pages flag', async () => {
    const fake = fakeWith({
      organization_announcements: [announcementRow(1, { show_on_league_homes: true })],
      organization_sponsor_ads: [adRow(2)],
    });
    const result = await listOrganizationPromotions(fake.db, 'actor', { organizationId: ORG_ID });
    expect(result).toMatchObject({
      ok: true,
      data: {
        allowed: true,
        autoCreated: false,
        announcementsDisplay: 'constant',
        announcements: [{ id: id(1), showOnLeagueHomes: true }],
        sponsorAds: [{ id: id(2), showOnLeagueHomes: false, imageUrl: `https://cdn.test/league-media/${AD_PHOTO}` }],
      },
    });
  });

  it('should list an automatic organization read-only rather than refuse it', async () => {
    const fake = promotionFakeDb({ organizations: [organization({ auto_created: true })] });
    const result = await listOrganizationPromotions(fake.db, 'actor', { organizationId: ORG_ID });
    expect(result).toMatchObject({ ok: true, data: { autoCreated: true } });
  });
});

import { DEFAULT_TIER_FEATURES, SubscriptionTier } from '@baseball/shared';
import { deleteLeagueAnnouncement, moveLeagueAnnouncement, saveLeagueAnnouncement } from '../league-announcements';
import { promotionFakeDb, type Row } from './promotion-fake-db';

jest.mock('../authorize', () => ({ authorizeLeagueStaff: jest.fn() }));
jest.mock('@/lib/features/effective-features', () => ({ loadLeagueFeatures: jest.fn() }));
jest.mock('@/lib/errors/report-error', () => ({ reportError: jest.fn() }));

const { authorizeLeagueStaff } = jest.requireMock('../authorize') as { authorizeLeagueStaff: jest.Mock };
const { loadLeagueFeatures } = jest.requireMock('@/lib/features/effective-features') as { loadLeagueFeatures: jest.Mock };
const { reportError } = jest.requireMock('@/lib/errors/report-error') as { reportError: jest.Mock };

const LEAGUE_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_LEAGUE = '22222222-2222-4222-8222-222222222222';
const PHOTO = `${LEAGUE_ID}/announcements/0b6c7c8e-1d2f-4a3b-9c4d-5e6f7a8b9c0d.png`;
const NEW_PHOTO = `${LEAGUE_ID}/announcements/1b6c7c8e-1d2f-4a3b-9c4d-5e6f7a8b9c0d.webp`;
const VERSION = '2027-01-01T00:00:00.123456+00:00';
const id = (n: number) => `aaaaaaaa-aaaa-4aaa-8aaa-${String(n).padStart(12, '0')}`;

const input = (overrides: Record<string, unknown> = {}) => ({
  leagueId: LEAGUE_ID,
  title: 'Registration opens',
  body: 'Sign up by Jan 5',
  imagePath: null,
  linkUrl: 'https://example.test/register',
  endsOn: '2027-01-05',
  timeZone: 'America/Chicago',
  ...overrides,
});

const row = (n: number, overrides: Row = {}): Row => ({
  id: id(n), league_id: LEAGUE_ID, title: `A${n}`, body: '', image_path: null, link_url: null,
  ends_at: null, time_zone: 'UTC', sort_order: n, updated_at: VERSION, ...overrides,
});

beforeEach(() => {
  authorizeLeagueStaff.mockReset().mockResolvedValue({ ok: true, data: { league: { id: LEAGUE_ID, name: 'L' }, role: 'league_admin', isLeagueAdmin: true } });
  loadLeagueFeatures.mockReset().mockResolvedValue(DEFAULT_TIER_FEATURES['all_star' as SubscriptionTier]);
  reportError.mockReset();
});

describe('saveLeagueAnnouncement', () => {
  it('should create last in order with the end of the end date in the entry zone', async () => {
    const fake = promotionFakeDb({ league_announcements: [row(0), row(4)] });
    const result = await saveLeagueAnnouncement(fake.db, 'actor', input());
    expect(result).toMatchObject({ ok: true });
    const created = fake.tables.league_announcements[2];
    expect(created).toMatchObject({
      league_id: LEAGUE_ID,
      title: 'Registration opens',
      body: 'Sign up by Jan 5',
      link_url: 'https://example.test/register',
      ends_at: '2027-01-06T06:00:00.000Z',
      time_zone: 'America/Chicago',
      sort_order: 5,
      created_by: 'actor',
    });
    expect(result).toEqual({ ok: true, data: { id: created.id } });
  });

  it('should refuse a 21st announcement', async () => {
    const fake = promotionFakeDb({ league_announcements: Array.from({ length: 20 }, (_, n) => row(n)) });
    const result = await saveLeagueAnnouncement(fake.db, 'actor', input());
    expect(result).toEqual({
      ok: false,
      code: 'conflict',
      error: 'A league can have at most 20 announcements. Delete one first.',
    });
    expect(fake.tables.league_announcements).toHaveLength(20);
  });

  it('should refuse a photo from another league', async () => {
    const fake = promotionFakeDb({ league_announcements: [] });
    const result = await saveLeagueAnnouncement(fake.db, 'actor', input({ imagePath: `${OTHER_LEAGUE}/announcements/x.png` }));
    expect(result).toEqual({ ok: false, code: 'invalid', error: "That photo doesn't belong to this league." });
    expect(fake.tables.league_announcements).toHaveLength(0);
  });

  it('should refuse without the plan', async () => {
    loadLeagueFeatures.mockResolvedValue(DEFAULT_TIER_FEATURES['pro' as SubscriptionTier]);
    const fake = promotionFakeDb({ league_announcements: [] });
    expect(await saveLeagueAnnouncement(fake.db, 'actor', input())).toMatchObject({ ok: false, code: 'forbidden' });
  });

  it('should remove the old photo after replacing it', async () => {
    const fake = promotionFakeDb({ league_announcements: [row(1, { image_path: PHOTO })] });
    const result = await saveLeagueAnnouncement(fake.db, 'actor', input({ id: id(1), expectedUpdatedAt: VERSION, imagePath: NEW_PHOTO }));
    expect(result).toEqual({ ok: true, data: { id: id(1) } });
    expect(fake.tables.league_announcements[0]).toMatchObject({ image_path: NEW_PHOTO, title: 'Registration opens', sort_order: 1 });
    expect(fake.removed).toEqual([[PHOTO]]);
  });

  it('should keep the photo when an edit leaves it', async () => {
    const fake = promotionFakeDb({ league_announcements: [row(1, { image_path: PHOTO })] });
    await saveLeagueAnnouncement(fake.db, 'actor', input({ id: id(1), expectedUpdatedAt: VERSION, imagePath: PHOTO }));
    expect(fake.removed).toEqual([]);
  });

  it('should refuse an edit of a version changed since it was opened, keeping both photos', async () => {
    const fake = promotionFakeDb({ league_announcements: [row(1, { image_path: NEW_PHOTO, updated_at: '2027-01-02T00:00:00+00:00' })] });
    const result = await saveLeagueAnnouncement(fake.db, 'actor', input({ id: id(1), expectedUpdatedAt: VERSION, imagePath: PHOTO }));
    expect(result).toEqual({
      ok: false,
      code: 'conflict',
      error: 'Someone else changed this since you opened it. Reload the page and try again.',
    });
    expect(fake.tables.league_announcements[0].image_path).toBe(NEW_PHOTO);
    expect(fake.removed).toEqual([]);
  });

  it('should refuse when the row changes between the read and the write', async () => {
    const fake = promotionFakeDb({ league_announcements: [row(1, { image_path: PHOTO })] });
    const realFrom = fake.db.from.bind(fake.db);
    let reads = 0;
    (fake.db as unknown as { from: (t: string) => unknown }).from = (table: string) => {
      const builder = realFrom(table) as unknown as Record<string, unknown>;
      const maybeSingle = builder.maybeSingle as () => Promise<unknown>;
      builder.maybeSingle = () => {
        reads += 1;
        // Another admin saves right after this read.
        return maybeSingle().then((value) => {
          fake.tables.league_announcements[0].updated_at = '2027-01-03T00:00:00+00:00';
          return value;
        });
      };
      return builder;
    };
    const result = await saveLeagueAnnouncement(fake.db, 'actor', input({ id: id(1), expectedUpdatedAt: VERSION, imagePath: NEW_PHOTO }));
    expect(reads).toBe(1);
    expect(result).toMatchObject({ ok: false, code: 'conflict' });
    expect(fake.tables.league_announcements[0].image_path).toBe(PHOTO);
    expect(fake.removed).toEqual([]);
  });

  it("should answer not found for another league's announcement", async () => {
    const fake = promotionFakeDb({ league_announcements: [row(1, { league_id: OTHER_LEAGUE })] });
    const result = await saveLeagueAnnouncement(fake.db, 'actor', input({ id: id(1), expectedUpdatedAt: VERSION }));
    expect(result).toMatchObject({ ok: false, code: 'not_found' });
    expect(fake.tables.league_announcements[0].title).toBe('A1');
  });

  it('should answer failed when the insert fails', async () => {
    const fake = promotionFakeDb({ league_announcements: [] }, { failTable: 'league_announcements' });
    expect(await saveLeagueAnnouncement(fake.db, 'actor', input())).toMatchObject({ ok: false, code: 'failed' });
  });
});

describe('deleteLeagueAnnouncement', () => {
  it('should remove the photo when deleting', async () => {
    const fake = promotionFakeDb({ league_announcements: [row(1, { image_path: PHOTO }), row(2)] });
    const result = await deleteLeagueAnnouncement(fake.db, 'actor', { leagueId: LEAGUE_ID, id: id(1) });
    expect(result).toEqual({ ok: true, data: { id: id(1) } });
    expect(fake.tables.league_announcements.map((r) => r.id)).toEqual([id(2)]);
    expect(fake.removed).toEqual([[PHOTO]]);
  });

  it('should still succeed and report when removing the photo fails', async () => {
    const fake = promotionFakeDb({ league_announcements: [row(1, { image_path: PHOTO })] }, { failRemove: true });
    const result = await deleteLeagueAnnouncement(fake.db, 'actor', { leagueId: LEAGUE_ID, id: id(1) });
    expect(result).toMatchObject({ ok: true });
    expect(reportError).toHaveBeenCalledWith('league.promotions', expect.anything(), expect.objectContaining({ userId: 'actor' }));
  });

  it("should answer not found for another league's announcement", async () => {
    const fake = promotionFakeDb({ league_announcements: [row(1, { league_id: OTHER_LEAGUE })] });
    const result = await deleteLeagueAnnouncement(fake.db, 'actor', { leagueId: LEAGUE_ID, id: id(1) });
    expect(result).toMatchObject({ ok: false, code: 'not_found' });
    expect(fake.tables.league_announcements).toHaveLength(1);
  });
});

describe('moveLeagueAnnouncement', () => {
  it('should move an announcement through the locking database function', async () => {
    const fake = promotionFakeDb({ league_announcements: [row(0), row(3), row(7)] });
    const result = await moveLeagueAnnouncement(fake.db, 'actor', { leagueId: LEAGUE_ID, id: id(7), direction: 'up' });
    expect(result).toEqual({ ok: true, data: { id: id(7) } });
    expect(fake.rpcCalls).toEqual([
      ['move_league_promotion', { p_kind: 'announcements', p_league_id: LEAGUE_ID, p_id: id(7), p_direction: 'up' }],
    ]);
  });

  it('should answer not found when the league has no such announcement', async () => {
    const fake = promotionFakeDb({ league_announcements: [row(0)] }, { rpcResult: { data: false, error: null } });
    const result = await moveLeagueAnnouncement(fake.db, 'actor', { leagueId: LEAGUE_ID, id: id(9), direction: 'down' });
    expect(result).toMatchObject({ ok: false, code: 'not_found' });
  });

  it('should answer failed when the move fails', async () => {
    const fake = promotionFakeDb({ league_announcements: [row(0)] }, { rpcResult: { data: null, error: { message: 'boom' } } });
    const result = await moveLeagueAnnouncement(fake.db, 'actor', { leagueId: LEAGUE_ID, id: id(0), direction: 'down' });
    expect(result).toMatchObject({ ok: false, code: 'failed' });
  });
});

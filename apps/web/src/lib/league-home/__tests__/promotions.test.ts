import type { SupabaseClient } from '@supabase/supabase-js';
import { SubscriptionTier } from '@baseball/shared';
import { loadLeaguePromotions } from '../promotions';

jest.mock('@/lib/league-tier', () => ({ resolveLeagueTier: jest.fn() }));
jest.mock('@/lib/errors/report-error', () => ({ reportError: jest.fn() }));

const { resolveLeagueTier } = jest.requireMock('@/lib/league-tier') as { resolveLeagueTier: jest.Mock };
const { reportError } = jest.requireMock('@/lib/errors/report-error') as { reportError: jest.Mock };

const LEAGUE_ID = '11111111-1111-4111-8111-111111111111';
const NOW = new Date('2027-05-01T12:00:00.000Z');

type Row = Record<string, unknown>;

function fakeDb(tables: Record<string, Row[]>, failing: string | null = null) {
  const queried: string[] = [];
  const db = {
    from(table: string) {
      queried.push(table);
      const filters: Array<[string, unknown]> = [];
      const builder: Record<string, unknown> = {
        select: () => builder,
        eq: (key: string, value: unknown) => {
          filters.push([key, value]);
          return builder;
        },
        order: () => builder,
        then: (resolve: (value: unknown) => unknown) =>
          Promise.resolve(
            table === failing
              ? { data: null, error: { message: 'boom' } }
              : {
                  data: (tables[table] ?? [])
                    .filter((row) => filters.every(([key, value]) => (row[key] ?? LEAGUE_ID) === value))
                    .sort((a, b) => Number(a.sort_order) - Number(b.sort_order)),
                  error: null,
                },
          ).then(resolve),
      };
      return builder;
    },
    storage: {
      from: (bucket: string) => ({
        getPublicUrl: (path: string) => ({ data: { publicUrl: `https://cdn.test/${bucket}/${path}` } }),
      }),
    },
  };
  return { db: db as unknown as SupabaseClient, queried };
}

const league = (announcements = 'constant', sponsorAds = 'slideshow') => ({
  id: LEAGUE_ID,
  announcements_display: announcements,
  sponsor_ads_display: sponsorAds,
});

const announcement = (id: string, sortOrder: number, endsAt: string | null, imagePath: string | null = null): Row => ({
  id,
  title: `Title ${id}`,
  body: 'Body',
  image_path: imagePath,
  link_url: null,
  ends_at: endsAt,
  sort_order: sortOrder,
});

const ad = (id: string, sortOrder: number, startsAt: string | null, endsAt: string | null): Row => ({
  id,
  sponsor_name: `Sponsor ${id}`,
  image_path: `${LEAGUE_ID}/ads/${id}.png`,
  link_url: 'https://sponsor.test',
  starts_at: startsAt,
  ends_at: endsAt,
  sort_order: sortOrder,
});

beforeEach(() => {
  resolveLeagueTier.mockReset().mockResolvedValue(SubscriptionTier.PRO);
  reportError.mockReset();
});

describe('loadLeaguePromotions', () => {
  it('should return only current items in sort order with public image urls', async () => {
    const { db } = fakeDb({
      league_announcements: [
        announcement('b', 2, null, `${LEAGUE_ID}/announcements/b.png`),
        announcement('ended', 1, '2027-05-01T00:00:00.000Z'),
        announcement('a', 0, '2027-05-02T00:00:00.000Z'),
      ],
      league_sponsor_ads: [
        ad('scheduled', 0, '2027-05-02T00:00:00.000Z', null),
        ad('running', 1, '2027-04-01T00:00:00.000Z', '2027-07-01T00:00:00.000Z'),
      ],
    });

    const result = await loadLeaguePromotions(db, league(), NOW);

    expect(result.announcements).toEqual({
      display: 'constant',
      items: [
        { id: 'a', title: 'Title a', body: 'Body', imageUrl: null, linkUrl: null },
        {
          id: 'b',
          title: 'Title b',
          body: 'Body',
          imageUrl: `https://cdn.test/league-media/${LEAGUE_ID}/announcements/b.png`,
          linkUrl: null,
        },
      ],
    });
    expect(result.sponsorAds).toEqual({
      display: 'slideshow',
      items: [
        {
          id: 'running',
          sponsorName: 'Sponsor running',
          imageUrl: `https://cdn.test/league-media/${LEAGUE_ID}/ads/running.png`,
          linkUrl: 'https://sponsor.test',
        },
      ],
    });
  });

  it("should leave out another league's items", async () => {
    const { db } = fakeDb({
      league_announcements: [{ ...announcement('mine', 0, null) }, { ...announcement('theirs', 1, null), league_id: 'other-league' }],
    });
    const result = await loadLeaguePromotions(db, league(), NOW);
    expect(result.announcements?.items.map((item) => item.id)).toEqual(['mine']);
  });

  it('should give when the next item starts or ends, so an open page can refresh then', async () => {
    const { db } = fakeDb({
      league_announcements: [announcement('a', 0, '2027-05-04T00:00:00.000Z')],
      league_sponsor_ads: [
        ad('scheduled', 0, '2027-05-02T07:00:00.000Z', null),
        ad('running', 1, '2027-04-01T00:00:00.000Z', '2027-07-01T00:00:00.000Z'),
      ],
    });
    const result = await loadLeaguePromotions(db, league(), NOW);
    expect(result.sponsorAds?.items.map((item) => item.id)).toEqual(['running']);
    expect(result.promotionsChangeAt).toBe('2027-05-02T07:00:00.000Z');
  });

  it('should give the start of a scheduled item even while nothing shows yet', async () => {
    const { db } = fakeDb({ league_sponsor_ads: [ad('scheduled', 0, '2027-05-02T07:00:00.000Z', null)] });
    const result = await loadLeaguePromotions(db, league('hidden', 'constant'), NOW);
    expect(result).toEqual({ announcements: null, sponsorAds: null, promotionsChangeAt: '2027-05-02T07:00:00.000Z' });
  });

  it('should return null for a hidden display without querying its table', async () => {
    const { db, queried } = fakeDb({ league_sponsor_ads: [ad('running', 0, null, null)] });
    const result = await loadLeaguePromotions(db, league('hidden', 'constant'), NOW);
    expect(result.announcements).toBeNull();
    expect(result.sponsorAds?.items).toHaveLength(1);
    expect(queried).not.toContain('league_announcements');
  });

  it('should return null for a block with no current items', async () => {
    const { db } = fakeDb({ league_announcements: [announcement('ended', 0, '2027-04-01T00:00:00.000Z')] });
    const result = await loadLeaguePromotions(db, league(), NOW);
    expect(result).toEqual({ announcements: null, sponsorAds: null, promotionsChangeAt: null });
  });

  it('should return nothing when the league plan lacks league management', async () => {
    resolveLeagueTier.mockResolvedValue(SubscriptionTier.STARTER);
    const { db, queried } = fakeDb({ league_announcements: [announcement('a', 0, null)] });
    const result = await loadLeaguePromotions(db, league(), NOW);
    expect(result).toEqual({ announcements: null, sponsorAds: null, promotionsChangeAt: null });
    expect(queried).toEqual([]);
  });

  it('should not look up the plan when both blocks are hidden', async () => {
    const { db } = fakeDb({});
    const result = await loadLeaguePromotions(db, league('hidden', 'hidden'), NOW);
    expect(result).toEqual({ announcements: null, sponsorAds: null, promotionsChangeAt: null });
    expect(resolveLeagueTier).not.toHaveBeenCalled();
  });

  it('should return nothing and report the error when a read fails', async () => {
    const { db } = fakeDb({ league_announcements: [announcement('a', 0, null)] }, 'league_sponsor_ads');
    const result = await loadLeaguePromotions(db, league(), NOW);
    expect(result).toEqual({ announcements: null, sponsorAds: null, promotionsChangeAt: null });
    expect(reportError).toHaveBeenCalledWith(
      'league.promotions',
      expect.anything(),
      expect.objectContaining({ details: expect.objectContaining({ leagueId: LEAGUE_ID }) }),
    );
  });
});

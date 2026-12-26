import type { SupabaseClient } from '@supabase/supabase-js';
import { SubscriptionTier, DEFAULT_TIER_FEATURES } from '@baseball/shared';
import { loadLeaguePromotions, loadTeamSponsorAds } from '../promotions';

jest.mock('@/lib/features/effective-features', () => ({ loadLeagueFeatures: jest.fn(), loadOrganizationFeatures: jest.fn() }));
jest.mock('@/lib/services/teams/team-sponsors', () => ({ teamSponsorsAllowed: jest.fn() }));
jest.mock('@/lib/errors/report-error', () => ({ reportError: jest.fn() }));

const { loadLeagueFeatures, loadOrganizationFeatures } = jest.requireMock('@/lib/features/effective-features') as {
  loadLeagueFeatures: jest.Mock;
  loadOrganizationFeatures: jest.Mock;
};
const { teamSponsorsAllowed } = jest.requireMock('@/lib/services/teams/team-sponsors') as { teamSponsorsAllowed: jest.Mock };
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
        maybeSingle: () =>
          Promise.resolve({
            data: (tables[table] ?? []).find((row) => filters.every(([key, value]) => row[key] === value)) ?? null,
            error: null,
          }),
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
  loadLeagueFeatures.mockReset().mockResolvedValue(DEFAULT_TIER_FEATURES[SubscriptionTier.PRO as SubscriptionTier]);
  loadOrganizationFeatures.mockReset().mockResolvedValue(DEFAULT_TIER_FEATURES[SubscriptionTier.PRO as SubscriptionTier]);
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
    loadLeagueFeatures.mockResolvedValue(DEFAULT_TIER_FEATURES[SubscriptionTier.STARTER as SubscriptionTier]);
    const { db, queried } = fakeDb({ league_announcements: [announcement('a', 0, null)] });
    const result = await loadLeaguePromotions(db, league(), NOW);
    expect(result).toEqual({ announcements: null, sponsorAds: null, promotionsChangeAt: null });
    expect(queried).toEqual([]);
  });

  it('should not look up the plan when both blocks are hidden', async () => {
    const { db } = fakeDb({});
    const result = await loadLeaguePromotions(db, league('hidden', 'hidden'), NOW);
    expect(result).toEqual({ announcements: null, sponsorAds: null, promotionsChangeAt: null });
    expect(loadLeagueFeatures).not.toHaveBeenCalled();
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

describe("loadLeaguePromotions with the organization's items", () => {
  const ORG_ID = '22222222-2222-4222-8222-222222222222';
  const leagueInOrg = (announcements = 'constant', sponsorAds = 'constant') => ({
    ...league(announcements, sponsorAds),
    organization_id: ORG_ID,
  });
  const orgAnnouncement = (id: string, sortOrder: number, flagged: boolean, endsAt: string | null = null): Row => ({
    ...announcement(id, sortOrder, endsAt),
    organization_id: ORG_ID,
    show_on_league_homes: flagged,
  });
  const orgAd = (id: string, sortOrder: number, flagged: boolean, startsAt: string | null = null, endsAt: string | null = null): Row => ({
    ...ad(id, sortOrder, startsAt, endsAt),
    image_path: `organizations/${ORG_ID}/ads/${id}.png`,
    organization_id: ORG_ID,
    show_on_league_homes: flagged,
  });

  it("should put the organization's flagged current items before the league's own", async () => {
    const { db } = fakeDb({
      league_announcements: [announcement('l1', 0, null)],
      organization_announcements: [orgAnnouncement('o1', 0, true), orgAnnouncement('o2', 1, false), orgAnnouncement('o3', 2, true, '2027-04-01T00:00:00.000Z')],
      league_sponsor_ads: [ad('la', 0, null, null)],
      organization_sponsor_ads: [orgAd('oa', 0, true)],
    });
    const result = await loadLeaguePromotions(db, leagueInOrg(), NOW);
    expect(result.announcements?.items.map((item) => item.id)).toEqual(['o1', 'l1']);
    expect(result.sponsorAds?.items.map((item) => item.id)).toEqual(['oa', 'la']);
    expect(result.sponsorAds?.items[0].imageUrl).toBe(`https://cdn.test/league-media/organizations/${ORG_ID}/ads/oa.png`);
    expect(loadOrganizationFeatures).toHaveBeenCalledWith(db, ORG_ID);
  });

  it("should show the organization's items on a league with none of its own", async () => {
    const { db } = fakeDb({ organization_announcements: [orgAnnouncement('o1', 0, true)] });
    const result = await loadLeaguePromotions(db, leagueInOrg('slideshow', 'hidden'), NOW);
    expect(result.announcements).toEqual({ display: 'slideshow', items: [expect.objectContaining({ id: 'o1' })] });
  });

  it("should show nothing for a league whose announcements are hidden, the organization's included", async () => {
    const { db, queried } = fakeDb({ organization_announcements: [orgAnnouncement('o1', 0, true)] });
    const result = await loadLeaguePromotions(db, leagueInOrg('hidden', 'constant'), NOW);
    expect(result.announcements).toBeNull();
    expect(queried).not.toContain('organization_announcements');
  });

  it("should leave out the organization's items when its plan lacks league management", async () => {
    loadOrganizationFeatures.mockResolvedValue(DEFAULT_TIER_FEATURES[SubscriptionTier.STARTER as SubscriptionTier]);
    const { db } = fakeDb({
      league_announcements: [announcement('l1', 0, null)],
      organization_announcements: [orgAnnouncement('o1', 0, true)],
    });
    const result = await loadLeaguePromotions(db, leagueInOrg(), NOW);
    expect(result.announcements?.items.map((item) => item.id)).toEqual(['l1']);
  });

  it('should show nothing when the league plan lacks league management', async () => {
    loadLeagueFeatures.mockResolvedValue(DEFAULT_TIER_FEATURES[SubscriptionTier.STARTER as SubscriptionTier]);
    loadOrganizationFeatures.mockResolvedValue(DEFAULT_TIER_FEATURES[SubscriptionTier.STARTER as SubscriptionTier]);
    const { db } = fakeDb({ organization_announcements: [orgAnnouncement('o1', 0, true)] });
    expect(await loadLeaguePromotions(db, leagueInOrg(), NOW)).toEqual({ announcements: null, sponsorAds: null, promotionsChangeAt: null });
  });

  it('should not check the organization plan when it has nothing flagged', async () => {
    const { db } = fakeDb({ organization_announcements: [orgAnnouncement('o1', 0, false)] });
    await loadLeaguePromotions(db, leagueInOrg(), NOW);
    expect(loadOrganizationFeatures).not.toHaveBeenCalled();
  });

  it('should take the earliest change across both owners', async () => {
    const { db } = fakeDb({
      league_announcements: [announcement('l1', 0, '2027-06-01T00:00:00.000Z')],
      organization_sponsor_ads: [orgAd('oa', 0, true, '2027-05-10T00:00:00.000Z', null)],
    });
    const result = await loadLeaguePromotions(db, leagueInOrg(), NOW);
    expect(result.promotionsChangeAt).toBe('2027-05-10T00:00:00.000Z');
  });

  it("should keep the league's own items when the organization read fails", async () => {
    const { db } = fakeDb({ league_announcements: [announcement('l1', 0, null)] }, 'organization_announcements');
    const result = await loadLeaguePromotions(db, leagueInOrg(), NOW);
    expect(result.announcements?.items.map((item) => item.id)).toEqual(['l1']);
    expect(reportError).toHaveBeenCalledWith('league.promotions', expect.anything(), expect.anything());
  });

  it('should read no organization items for a league without an organization', async () => {
    const { db, queried } = fakeDb({ organization_announcements: [orgAnnouncement('o1', 0, true)] });
    const result = await loadLeaguePromotions(db, league(), NOW);
    expect(result.announcements).toBeNull();
    expect(queried).not.toContain('organization_announcements');
  });

  it("should leave out an automatic organization's items", async () => {
    const { db } = fakeDb({
      organizations: [{ id: ORG_ID, auto_created: true }],
      league_announcements: [announcement('l1', 0, null)],
      organization_announcements: [orgAnnouncement('o1', 0, true)],
    });
    const result = await loadLeaguePromotions(db, leagueInOrg(), NOW);
    expect(result.announcements?.items.map((item) => item.id)).toEqual(['l1']);
  });

  it("should leave out another organization's flagged items", async () => {
    const { db } = fakeDb({
      organization_announcements: [{ ...orgAnnouncement('elsewhere', 0, true), organization_id: '99999999-9999-4999-8999-999999999999' }],
    });
    const result = await loadLeaguePromotions(db, leagueInOrg(), NOW);
    expect(result.announcements).toBeNull();
  });
});


describe('loadTeamSponsorAds', () => {
  const TEAM_ID = 'team-1';
  const teamAd = (id: string, sortOrder: number, startsAt: string | null, endsAt: string | null, column = 'team_id'): Row => ({
    ...ad(id, sortOrder, startsAt, endsAt),
    image_path: `teams/${TEAM_ID}/ads/${id}.png`,
    team_id: null,
    opponent_team_id: null,
    [column]: TEAM_ID,
  });
  const owner = { kind: 'team' as const, id: TEAM_ID };

  beforeEach(() => {
    teamSponsorsAllowed.mockReset().mockResolvedValue({ allowed: true, noLeague: false });
  });

  it('should return current ads only, in order, as a constant block', async () => {
    const { db } = fakeDb({
      team_sponsor_ads: [
        teamAd('b', 2, null, null),
        teamAd('scheduled', 0, '2027-05-02T00:00:00.000Z', null),
        teamAd('ended', 1, null, '2027-04-01T00:00:00.000Z'),
        teamAd('a', 3, '2027-04-01T00:00:00.000Z', '2027-07-01T00:00:00.000Z'),
        { ...teamAd('other', 0, null, null), team_id: 'team-2' },
      ],
    });
    const result = await loadTeamSponsorAds(db, owner, 'constant', NOW);
    expect(result.sponsorAds?.display).toBe('constant');
    expect(result.sponsorAds?.items.map((item) => item.id)).toEqual(['b', 'a']);
    expect(result.sponsorAds?.items[0].imageUrl).toBe(`https://cdn.test/league-media/teams/${TEAM_ID}/ads/b.png`);
    expect(result.promotionsChangeAt).toBe('2027-05-02T00:00:00.000Z');
  });

  it('should read a league-owned team by its opponent team column', async () => {
    const { db, queried } = fakeDb({ team_sponsor_ads: [teamAd('o', 0, null, null, 'opponent_team_id')] });
    const result = await loadTeamSponsorAds(db, { kind: 'opponent_team', id: TEAM_ID }, 'slideshow', NOW);
    expect(result.sponsorAds?.items.map((item) => item.id)).toEqual(['o']);
    expect(queried).toContain('team_sponsor_ads');
  });

  it('should return null for a hidden display without reading', async () => {
    const { db, queried } = fakeDb({ team_sponsor_ads: [teamAd('a', 0, null, null)] });
    expect(await loadTeamSponsorAds(db, owner, 'hidden', NOW)).toEqual({ sponsorAds: null, promotionsChangeAt: null });
    expect(await loadTeamSponsorAds(db, owner, null, NOW)).toEqual({ sponsorAds: null, promotionsChangeAt: null });
    expect(queried).toEqual([]);
  });

  it('should return null when the plan does not allow sponsors', async () => {
    teamSponsorsAllowed.mockResolvedValue({ allowed: false, noLeague: false });
    const { db, queried } = fakeDb({ team_sponsor_ads: [teamAd('a', 0, null, null)] });
    expect(await loadTeamSponsorAds(db, owner, 'constant', NOW)).toEqual({ sponsorAds: null, promotionsChangeAt: null });
    expect(queried).toEqual([]);
  });

  it('should report a failed read as team.sponsors and give null', async () => {
    const { db } = fakeDb({ team_sponsor_ads: [teamAd('a', 0, null, null)] }, 'team_sponsor_ads');
    expect(await loadTeamSponsorAds(db, owner, 'constant', NOW)).toEqual({ sponsorAds: null, promotionsChangeAt: null });
    expect(reportError).toHaveBeenCalledWith(
      'team.sponsors',
      expect.anything(),
      expect.objectContaining({ details: { ownerKind: 'team', ownerId: TEAM_ID, step: 'loadTeamSponsorAds' } }),
    );
  });
});

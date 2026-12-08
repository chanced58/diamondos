import {
  MAX_ORGANIZATION_ANNOUNCEMENTS,
  MAX_ORGANIZATION_SPONSOR_ADS,
  moveOrganizationPromotionInputSchema,
  organizationPromotionItemInputSchema,
  organizationPromotionsInputSchema,
  saveLeagueAnnouncementInputSchema,
  saveLeagueSponsorAdInputSchema,
  saveOrganizationAnnouncementInputSchema,
  saveOrganizationSponsorAdInputSchema,
  setOrganizationPromotionDisplayInputSchema,
} from '../league-promotions';
import { setOrganizationLeagueHiddenInputSchema } from '../organization';

const ORG_ID = '22222222-2222-4222-8222-222222222222';
const LEAGUE_ID = '11111111-1111-4111-8111-111111111111';
const ITEM_ID = '33333333-3333-4333-8333-333333333333';

const announcement = {
  organizationId: ORG_ID,
  title: 'T',
  imagePath: null,
  linkUrl: '',
  endsOn: null,
  timeZone: 'America/Chicago',
};

const ad = {
  organizationId: ORG_ID,
  sponsorName: 'Acme',
  imagePath: `organizations/${ORG_ID}/ads/a.png`,
  linkUrl: null,
  startsOn: null,
  endsOn: null,
  timeZone: 'America/Chicago',
};

describe('organization promotion schemas', () => {
  it('keeps the same limits as leagues', () => {
    expect(MAX_ORGANIZATION_ANNOUNCEMENTS).toBe(20);
    expect(MAX_ORGANIZATION_SPONSOR_ADS).toBe(30);
  });

  it('should default an announcement to staying off league pages and read a blank link as none', () => {
    const parsed = saveOrganizationAnnouncementInputSchema.parse(announcement);
    expect(parsed.showOnLeagueHomes).toBe(false);
    expect(parsed.linkUrl).toBeNull();
    expect(parsed.organizationId).toBe(ORG_ID);
  });

  it('should keep showOnLeagueHomes when sent', () => {
    expect(saveOrganizationAnnouncementInputSchema.parse({ ...announcement, showOnLeagueHomes: true }).showOnLeagueHomes).toBe(true);
    expect(saveOrganizationSponsorAdInputSchema.parse({ ...ad, showOnLeagueHomes: true }).showOnLeagueHomes).toBe(true);
  });

  it('should refuse an edit without the version it opened', () => {
    expect(saveOrganizationAnnouncementInputSchema.safeParse({ ...announcement, id: ITEM_ID }).success).toBe(false);
    expect(saveOrganizationSponsorAdInputSchema.safeParse({ ...ad, id: ITEM_ID }).success).toBe(false);
  });

  it('should refuse a sponsor ad ending before it starts', () => {
    const result = saveOrganizationSponsorAdInputSchema.safeParse({ ...ad, startsOn: '2027-02-01', endsOn: '2027-01-01' });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0].message).toBe("The end date can't be before the start date.");
    }
  });

  it('should keep the league schemas keyed by league only', () => {
    expect(saveLeagueAnnouncementInputSchema.safeParse(announcement).success).toBe(false);
    expect(saveLeagueSponsorAdInputSchema.safeParse(ad).success).toBe(false);
    const leagueParsed = saveLeagueAnnouncementInputSchema.parse({ ...announcement, organizationId: undefined, leagueId: LEAGUE_ID });
    expect('showOnLeagueHomes' in leagueParsed).toBe(false);
  });

  it('should parse the organization item, move and display inputs', () => {
    expect(organizationPromotionsInputSchema.parse({ organizationId: ORG_ID })).toEqual({ organizationId: ORG_ID });
    expect(organizationPromotionItemInputSchema.safeParse({ organizationId: ORG_ID, id: ITEM_ID }).success).toBe(true);
    expect(moveOrganizationPromotionInputSchema.safeParse({ organizationId: ORG_ID, id: ITEM_ID, direction: 'sideways' }).success).toBe(false);
    expect(
      setOrganizationPromotionDisplayInputSchema.safeParse({ organizationId: ORG_ID, kind: 'sponsorAds', display: 'slideshow' }).success,
    ).toBe(true);
  });

  it('should parse hiding a league from the organization home', () => {
    expect(setOrganizationLeagueHiddenInputSchema.parse({ organizationId: ORG_ID, leagueId: LEAGUE_ID, hidden: true })).toEqual({
      organizationId: ORG_ID,
      leagueId: LEAGUE_ID,
      hidden: true,
    });
    expect(setOrganizationLeagueHiddenInputSchema.safeParse({ organizationId: ORG_ID, leagueId: 'nope', hidden: true }).success).toBe(false);
  });
});

import {
  saveLeagueAnnouncementInputSchema,
  saveLeagueSponsorAdInputSchema,
  setLeaguePromotionDisplayInputSchema,
} from '../league-promotions';

const LEAGUE_ID = '11111111-1111-4111-8111-111111111111';

const announcement = {
  leagueId: LEAGUE_ID,
  title: 'Registration opens',
  body: 'Sign up by Jan 5',
  imagePath: null,
  linkUrl: 'https://example.test/register',
  endsOn: '2027-01-05',
  timeZone: 'America/Chicago',
};

const ad = {
  leagueId: LEAGUE_ID,
  sponsorName: "Joe's Pizza",
  imagePath: `${LEAGUE_ID}/ads/a.png`,
  linkUrl: null,
  startsOn: '2027-04-01',
  endsOn: '2027-06-30',
  timeZone: 'America/Chicago',
};

describe('saveLeagueAnnouncementInputSchema', () => {
  it('should accept a full announcement', () => {
    expect(saveLeagueAnnouncementInputSchema.safeParse(announcement).success).toBe(true);
  });

  it('should refuse a javascript: link', () => {
    const result = saveLeagueAnnouncementInputSchema.safeParse({ ...announcement, linkUrl: 'javascript:alert(1)' });
    expect(result.success).toBe(false);
  });

  it('should refuse an ftp link with the http message', () => {
    const result = saveLeagueAnnouncementInputSchema.safeParse({ ...announcement, linkUrl: 'ftp://example.test/x' });
    expect(result.success ? null : result.error.issues[0]?.message).toBe('Links must start with http:// or https://.');
  });

  it('should read an empty link as none', () => {
    const result = saveLeagueAnnouncementInputSchema.parse({ ...announcement, linkUrl: '  ' });
    expect(result.linkUrl).toBeNull();
  });

  it('should refuse a 121-character title', () => {
    expect(saveLeagueAnnouncementInputSchema.safeParse({ ...announcement, title: 'a'.repeat(121) }).success).toBe(false);
  });

  it('should refuse a blank title', () => {
    expect(saveLeagueAnnouncementInputSchema.safeParse({ ...announcement, title: '   ' }).success).toBe(false);
  });

  it('should refuse a 2001-character message', () => {
    expect(saveLeagueAnnouncementInputSchema.safeParse({ ...announcement, body: 'a'.repeat(2001) }).success).toBe(false);
  });

  it('should refuse an unknown time zone', () => {
    expect(saveLeagueAnnouncementInputSchema.safeParse({ ...announcement, timeZone: 'Mars/Olympus' }).success).toBe(false);
  });

  it('should refuse a date that is not a calendar day', () => {
    expect(saveLeagueAnnouncementInputSchema.safeParse({ ...announcement, endsOn: '2027-02-30' }).success).toBe(false);
  });
});

describe('saveLeagueSponsorAdInputSchema', () => {
  it('should accept a full ad', () => {
    expect(saveLeagueSponsorAdInputSchema.safeParse(ad).success).toBe(true);
  });

  it('should refuse an 81-character sponsor name', () => {
    expect(saveLeagueSponsorAdInputSchema.safeParse({ ...ad, sponsorName: 'a'.repeat(81) }).success).toBe(false);
  });

  it('should refuse an ad without a photo', () => {
    expect(saveLeagueSponsorAdInputSchema.safeParse({ ...ad, imagePath: '' }).success).toBe(false);
  });

  it('should refuse an ad that ends before it starts', () => {
    const result = saveLeagueSponsorAdInputSchema.safeParse({ ...ad, startsOn: '2027-06-30', endsOn: '2027-04-01' });
    expect(result.success ? null : result.error.issues[0]?.message).toBe("The end date can't be before the start date.");
  });

  it('should accept an ad that starts and ends on the same day', () => {
    expect(saveLeagueSponsorAdInputSchema.safeParse({ ...ad, startsOn: '2027-04-01', endsOn: '2027-04-01' }).success).toBe(true);
  });
});

describe('setLeaguePromotionDisplayInputSchema', () => {
  it('should refuse an unknown display', () => {
    const input = { leagueId: LEAGUE_ID, kind: 'sponsorAds', display: 'banner' };
    expect(setLeaguePromotionDisplayInputSchema.safeParse(input).success).toBe(false);
  });

  it('should accept hidden', () => {
    const input = { leagueId: LEAGUE_ID, kind: 'announcements', display: 'hidden' };
    expect(setLeaguePromotionDisplayInputSchema.safeParse(input).success).toBe(true);
  });
});

describe('editing an existing item', () => {
  it('should ask for the version the editor opened', () => {
    const result = saveLeagueSponsorAdInputSchema.safeParse({ ...ad, id: '22222222-2222-4222-8222-222222222222' });
    expect(result.success).toBe(false);
  });

  it('should accept an edit that names its version', () => {
    const edit = { ...announcement, id: '22222222-2222-4222-8222-222222222222', expectedUpdatedAt: '2027-01-01T00:00:00.123456+00:00' };
    expect(saveLeagueAnnouncementInputSchema.safeParse(edit).success).toBe(true);
  });
});

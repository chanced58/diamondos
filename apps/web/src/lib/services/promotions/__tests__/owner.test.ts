import {
  isTeamOwner,
  mediaPrefix,
  ownerColumn,
  ownerNoun,
  ownerTable,
  ownsOwnerMediaPath,
  promotionErrorArea,
  promotionTable,
  type PromotionOwner,
} from '../owner';

const TEAM: PromotionOwner = { kind: 'team', id: 'T1' };
const OPPONENT: PromotionOwner = { kind: 'opponent_team', id: 'O1' };

describe('team sponsor owners', () => {
  it('should map team owners to the team sponsor table, column and table', () => {
    expect(isTeamOwner(TEAM)).toBe(true);
    expect(isTeamOwner(OPPONENT)).toBe(true);
    expect(isTeamOwner({ kind: 'league', id: 'L' })).toBe(false);
    expect(promotionTable(TEAM, 'sponsorAds')).toBe('team_sponsor_ads');
    expect(promotionTable(OPPONENT, 'sponsorAds')).toBe('team_sponsor_ads');
    expect(ownerColumn(TEAM)).toBe('team_id');
    expect(ownerColumn(OPPONENT)).toBe('opponent_team_id');
    expect(ownerTable(TEAM)).toBe('teams');
    expect(ownerTable(OPPONENT)).toBe('opponent_teams');
    expect(ownerNoun(TEAM)).toBe('team');
    expect(ownerNoun(OPPONENT)).toBe('team');
    expect(promotionErrorArea(TEAM)).toBe('team.sponsors');
    expect(promotionErrorArea(OPPONENT)).toBe('team.sponsors');
  });

  it('should throw for the announcements of a team', () => {
    expect(() => promotionTable(TEAM, 'announcements')).toThrow('Teams have no announcements.');
    expect(() => promotionTable(OPPONENT, 'announcements')).toThrow('Teams have no announcements.');
  });

  it('should keep the league and organization mappings', () => {
    expect(promotionTable({ kind: 'league', id: 'L' }, 'announcements')).toBe('league_announcements');
    expect(promotionTable({ kind: 'organization', id: 'O' }, 'sponsorAds')).toBe('organization_sponsor_ads');
    expect(ownerNoun({ kind: 'league', id: 'L' })).toBe('league');
    expect(mediaPrefix({ kind: 'league', id: 'L' }, 'sponsorAds')).toBe('L/ads/');
    expect(mediaPrefix({ kind: 'organization', id: 'O' }, 'announcements')).toBe('organizations/O/announcements/');
  });

  it('should put team photos under teams/ and opponent-teams/', () => {
    expect(mediaPrefix(TEAM, 'sponsorAds')).toBe('teams/T1/ads/');
    expect(mediaPrefix(OPPONENT, 'sponsorAds')).toBe('opponent-teams/O1/ads/');
  });

  it('should accept only the team own photo paths', () => {
    expect(ownsOwnerMediaPath(TEAM, 'sponsorAds', 'teams/T1/ads/a1.png')).toBe(true);
    expect(ownsOwnerMediaPath(TEAM, 'sponsorAds', 'teams/other/ads/a1.png')).toBe(false);
    expect(ownsOwnerMediaPath(TEAM, 'sponsorAds', 'L1/ads/a1.png')).toBe(false);
    expect(ownsOwnerMediaPath(TEAM, 'sponsorAds', 'opponent-teams/T1/ads/a1.png')).toBe(false);
    expect(ownsOwnerMediaPath(TEAM, 'sponsorAds', 'teams/T1/ads/../x.png')).toBe(false);
    expect(ownsOwnerMediaPath(OPPONENT, 'sponsorAds', 'opponent-teams/O1/ads/a1.webp')).toBe(true);
    expect(ownsOwnerMediaPath(OPPONENT, 'sponsorAds', 'teams/O1/ads/a1.webp')).toBe(false);
  });
});

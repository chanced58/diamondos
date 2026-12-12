import { subscriptionEntityOptions } from '../subscription-entity-options';

const input = {
  organizations: [
    { id: 'org-metro', name: 'Metro Baseball', autoCreated: false },
    { id: 'org-auto', name: 'Valley League', autoCreated: true },
  ],
  leagues: [
    { id: 'league-north', name: 'Metro North', organizationId: 'org-metro' },
    { id: 'league-valley', name: 'Valley League', organizationId: 'org-auto' },
  ],
  teams: [
    { id: 'team-league', name: 'Valley Hawks' },
    { id: 'team-solo', name: 'Travel Tigers' },
  ],
  teamIdsInLeagues: ['team-league'],
};

describe('subscriptionEntityOptions', () => {
  it('should offer real organizations and not a league\'s automatic organization', () => {
    expect(subscriptionEntityOptions(input).organizations).toEqual([{ id: 'org-metro', name: 'Metro Baseball' }]);
  });

  it('should offer only leagues that are in no real organization', () => {
    expect(subscriptionEntityOptions(input).leagues).toEqual([{ id: 'league-valley', name: 'Valley League' }]);
  });

  it('should offer only teams that are in no league', () => {
    expect(subscriptionEntityOptions(input).teams).toEqual([{ id: 'team-solo', name: 'Travel Tigers' }]);
  });

  it('should treat an organization with an unknown automatic flag as a real organization', () => {
    const options = subscriptionEntityOptions({
      ...input,
      organizations: [{ id: 'org-metro', name: 'Metro Baseball', autoCreated: null }],
    });
    expect(options.organizations).toEqual([{ id: 'org-metro', name: 'Metro Baseball' }]);
    expect(options.leagues).toEqual([{ id: 'league-valley', name: 'Valley League' }]);
  });
});

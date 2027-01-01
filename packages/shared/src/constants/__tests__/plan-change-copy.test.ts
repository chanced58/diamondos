import { FEATURE_CATALOG } from '../feature-catalog';
import { PLAN_CHANGE_COPY, type BillingOwnerType } from '../plan-change-copy';
import { FREE_GAME_LIMIT, STAFF_LIMIT, Feature } from '../tiers';

const OWNERS: BillingOwnerType[] = ['team', 'organization'];

describe('PLAN_CHANGE_COPY', () => {
  it('should have an entry for every catalog feature', () => {
    for (const { key } of FEATURE_CATALOG) {
      expect(PLAN_CHANGE_COPY[key]).toBeDefined();
    }
  });

  it('should have a loss line for every owner a feature applies to', () => {
    for (const { key } of FEATURE_CATALOG) {
      const entry = PLAN_CHANGE_COPY[key];
      expect(entry.appliesTo.length).toBeGreaterThan(0);
      for (const owner of entry.appliesTo) {
        expect(entry.loss(owner, {}).trim().length).toBeGreaterThan(0);
      }
    }
  });

  it('should apply only the registration form to organizations alone', () => {
    expect(PLAN_CHANGE_COPY[Feature.CUSTOM_REGISTRATION_FORM].appliesTo).toEqual(['organization']);
    for (const { key } of FEATURE_CATALOG) {
      if (key === Feature.CUSTOM_REGISTRATION_FORM) continue;
      expect(PLAN_CHANGE_COPY[key].appliesTo).toEqual(OWNERS);
    }
  });

  it('should use no em dashes and no empty data lines', () => {
    for (const { key } of FEATURE_CATALOG) {
      const entry = PLAN_CHANGE_COPY[key];
      for (const owner of entry.appliesTo) {
        expect(entry.loss(owner, { staff: 5, documents: 2 })).not.toContain('\u2014');
      }
      const data = entry.data({ documents: 2, announcements: 2, topicChannels: 2 });
      if (data !== null) expect(data.trim().length).toBeGreaterThan(0);
    }
  });

  describe('unlimited staff', () => {
    const entry = PLAN_CHANGE_COPY[Feature.UNLIMITED_STAFF];

    it('should name the staff count and the limit for a team', () => {
      expect(STAFF_LIMIT).toBe(3);
      expect(entry.loss('team', { staff: 5 })).toBe(
        "You have 5 coaching staff, pending invitations included. They all stay, but you can't add staff while you have 3 or more.",
      );
    });

    it('should state the limit when the staff count is unknown or under it', () => {
      expect(entry.loss('team', {})).toBe('You can have up to 3 coaching staff.');
      expect(entry.loss('team', { staff: 2 })).toBe('You can have up to 3 coaching staff.');
    });

    it('should count the teams that cannot add staff for an organization', () => {
      expect(entry.loss('organization', { teamsAtStaffLimit: 2 })).toContain("2 teams");
      expect(entry.loss('organization', { teamsAtStaffLimit: 2 })).toContain("can't add staff");
      expect(entry.loss('organization', { teamsAtStaffLimit: 1 })).toContain('1 team ');
      expect(entry.loss('organization', {})).toContain('up to 3 coaching staff');
    });

    it('should say nobody is removed', () => {
      expect(entry.data({})).toContain('Nobody is removed');
    });
  });

  describe('counts in data lines', () => {
    it('should show a document count only above zero, singular for one', () => {
      const { data } = PLAN_CHANGE_COPY[Feature.PLAYER_DOCUMENTS];
      expect(data({ documents: 1 })).toBe('Kept. 1 document stays saved.');
      expect(data({ documents: 3 })).toBe('Kept. 3 documents stay saved.');
      expect(data({ documents: 0 })).toBe('Kept.');
      expect(data({})).toBe('Kept.');
    });

    it('should show message and channel counts with correct plurals', () => {
      expect(PLAN_CHANGE_COPY[Feature.ANNOUNCEMENT_CHANNELS].data({ announcements: 1 })).toContain('1 message');
      expect(PLAN_CHANGE_COPY[Feature.ANNOUNCEMENT_CHANNELS].data({ announcements: 4 })).toContain('4 messages');
      expect(PLAN_CHANGE_COPY[Feature.ANNOUNCEMENT_CHANNELS].data({ announcements: 0 })).not.toMatch(/\d/);
      expect(PLAN_CHANGE_COPY[Feature.TOPIC_CHANNELS].data({ topicChannels: 1 })).toBe('Kept. 1 channel stays saved.');
      expect(PLAN_CHANGE_COPY[Feature.TOPIC_CHANNELS].data({ topicChannels: 2 })).toBe('Kept. 2 channels stay saved.');
    });
  });

  it.each<[Feature, string, string]>([
    [
      Feature.UNLIMITED_GAMES,
      'You can add up to 10 games a year. Games already on the schedule stay and can be scored.',
      'Your teams can add up to 10 games a year each. Games already on the schedule stay and can be scored.',
    ],
    [
      Feature.TOURNAMENTS,
      'Tournaments are hidden for your team and no new ones can be entered. Tournament games already on the schedule can still be scored.',
      'Tournaments are hidden for your teams and no new ones can be entered. Tournament games already on the schedule can still be scored.',
    ],
    [
      Feature.FACILITIES,
      'Facility bookings are hidden for your team and no new ones can be made.',
      'Facility bookings are hidden for your teams and no new ones can be made.',
    ],
  ])('should say what losing %s does, and that everything is kept', (feature, team, organization) => {
    const { loss, data } = PLAN_CHANGE_COPY[feature];
    expect(loss('team', {})).toBe(team);
    expect(loss('organization', {})).toBe(organization);
    expect(data({})).toBe('Kept.');
  });

  it('should state the game limit the app enforces', () => {
    expect(PLAN_CHANGE_COPY[Feature.UNLIMITED_GAMES].loss('team', {})).toContain(`up to ${FREE_GAME_LIMIT} games`);
  });

  describe('what the app actually does', () => {
    it('should say custom branding cannot be changed, not that the logo stops showing', () => {
      for (const owner of OWNERS) {
        const loss = PLAN_CHANGE_COPY[Feature.CUSTOM_BRANDING].loss(owner, {});
        expect(loss).toContain("can't be changed");
        expect(loss).not.toContain('stop showing your logo');
      }
    });

    it('should say MaxPreps covers high school teams only', () => {
      for (const owner of OWNERS) {
        expect(PLAN_CHANGE_COPY[Feature.MAXPREPS_EXPORT].loss(owner, {})).toContain('high school teams only');
      }
    });

    it('should cover the organization home page when league management ends', () => {
      const loss = PLAN_CHANGE_COPY[Feature.LEAGUE_MANAGEMENT].loss('organization', {});
      expect(loss).toContain('home page');
      expect(loss).toContain('leagues');
    });

    it('should say only what changes when league management changes in one place', () => {
      const { gain, loss } = PLAN_CHANGE_COPY[Feature.LEAGUE_MANAGEMENT];
      for (const line of [gain, loss]) {
        const home = line?.('organization', { leagueManagement: 'organization_home' });
        expect(home).toContain("organization's home page");
        expect(home).not.toMatch(/menus|league-owned/);
        const leagues = line?.('organization', { leagueManagement: 'leagues' });
        expect(leagues).toMatch(/menus/);
        expect(leagues).toContain('for leagues that schedule their own games');
        expect(leagues).not.toContain('home page');
      }
    });

    it('should speak to a team only of the links it sees, never of running a league', () => {
      const { gain, loss } = PLAN_CHANGE_COPY[Feature.LEAGUE_MANAGEMENT];
      for (const line of [gain, loss]) {
        for (const leagueLinks of ['web_and_phone', 'phone'] as const) {
          const text = line?.('team', { leagueLinks });
          expect(text).toContain('More tab in the phone app');
          expect(text).not.toMatch(/Import|announcements|sponsors|schedule/i);
        }
        expect(line?.('team', { leagueLinks: 'phone' })).toMatch(/links to your league (stay|are already) in the web menu/);
      }
    });

    it('should count the leagues when only some change, one or several', () => {
      const { gain, loss } = PLAN_CHANGE_COPY[Feature.LEAGUE_MANAGEMENT];
      const some = (changed: number) => ({ someLeagues: { changed, total: 3 } });
      expect(gain?.('organization', some(1))).toBe(
        "Announcements and sponsors on your organization's home page and the pages of 1 of your 3 leagues, and sponsors on the pages of teams in that league, league-owned teams included. In that league, Import and the League links show in the menus, and so do games, fields and the schedule builder if it schedules its own games.",
      );
      expect(loss('organization', { ...some(2), leagueManagement: 'leagues' })).toBe(
        'Announcements and sponsors stop showing on the pages of 2 of your 3 leagues. Sponsors also stop showing on the pages of teams in those leagues, league-owned teams included, except teams that keep custom branding or are in another league with league management. In those leagues, Import and the League links leave the menus, and so do games, fields and the schedule builder if they schedule their own games.',
      );
    });

    it("should say sponsors follow the leagues' league management on team pages, and not when only the home page changes", () => {
      const { gain, loss } = PLAN_CHANGE_COPY[Feature.LEAGUE_MANAGEMENT];
      for (const leagueManagement of [undefined, 'leagues'] as const) {
        expect(gain?.('organization', { leagueManagement })).toContain(
          "your leagues' pages, and sponsors on your teams' pages, league-owned teams included.",
        );
        expect(loss('organization', { leagueManagement })).toContain(
          "your leagues' pages. Sponsors also stop showing on your teams' pages, league-owned teams included, except teams that keep custom branding or are in another league with league management.",
        );
      }
      for (const line of [gain, loss]) {
        expect(line?.('organization', { leagueManagement: 'organization_home' })).not.toMatch(/team/);
      }
    });

    it('should speak of team sponsors with custom branding only where that alone decides them', () => {
      const { gain, loss } = PLAN_CHANGE_COPY[Feature.CUSTOM_BRANDING];
      const teamLoss = "Your team's logo and colors stay, but they can't be changed.";
      const teamGain = "Add or change your team's logo and colors.";
      expect(loss('team', {})).toBe(teamLoss);
      expect(gain?.('team', {})).toBe(teamGain);
      expect(loss('team', { brandingSponsors: 'team' })).toBe(`${teamLoss} Sponsors stop showing on your team's page.`);
      expect(gain?.('team', { brandingSponsors: 'team' })).toBe(`${teamGain} Sponsors can show on your team's page.`);
      // A team in no league shows no sponsors, so it has none to lose.
      expect(loss('team', { brandingSponsors: 'once_in_a_league' })).toBe(teamLoss);
      expect(gain?.('team', { brandingSponsors: 'once_in_a_league' })).toBe(
        `${teamGain} Sponsors can show on your team's page once it's in a league.`,
      );

      const organizationLoss = "Your teams' logos and colors stay, but they can't be changed.";
      const organizationGain = "Add or change your teams' logos and colors.";
      expect(loss('organization', {})).toBe(organizationLoss);
      expect(gain?.('organization', {})).toBe(organizationGain);
      expect(loss('organization', { brandingSponsorTeams: 0 })).toBe(organizationLoss);
      expect(loss('organization', { brandingSponsorTeams: 1 })).toBe(
        `${organizationLoss} Sponsors stop showing on the page of 1 team in a league without league management.`,
      );
      expect(gain?.('organization', { brandingSponsorTeams: 3 })).toBe(
        `${organizationGain} Sponsors can also show on the pages of 3 teams in leagues without league management.`,
      );
    });

    it('should replace the catalog description only where that promises more than the feature turns on', () => {
      const replaced = FEATURE_CATALOG.filter(({ key }) => PLAN_CHANGE_COPY[key].gain).map(({ key }) => [
        key,
        PLAN_CHANGE_COPY[key].gain?.('team', {}),
      ]);
      expect(Object.fromEntries(replaced)).toEqual({
        [Feature.OPPONENT_TRACKING]: "Opponents' season batting and pitching stats, and AI scouting cards.",
        [Feature.LEAGUE_WIDE_STATS]: 'League Stats and Team Comparison, for teams in a league.',
        [Feature.TOPIC_CHANNELS]: 'Create channels for separate topics.',
        [Feature.PUSH_NOTIFICATIONS]:
          "Push notifications for practice reminders, pitch count alerts and scorebooks that don't match.",
        [Feature.PITCH_COUNT_COMPLIANCE]: 'Pitch count alerts for teams with a pitch count rule, and the bullpen planner.',
        [Feature.MAXPREPS_EXPORT]: 'Export game data for MaxPreps, for high school teams.',
        [Feature.CUSTOM_BRANDING]: "Add or change your team's logo and colors.",
        [Feature.LEAGUE_MANAGEMENT]:
          'The links to your league show in the web menu, and League shows in the More tab in the phone app.',
      });
    });

    it('should speak of teams for an organization and the team for a team', () => {
      const pitch = PLAN_CHANGE_COPY[Feature.PITCH_TYPE_LOCATION];
      expect(pitch.loss('team', {})).toContain('your team');
      expect(pitch.loss('organization', {})).toContain('teams');
    });
  });
});

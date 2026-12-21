import { FEATURE_CATALOG } from '../feature-catalog';
import { PLAN_CHANGE_COPY, type BillingOwnerType } from '../plan-change-copy';
import { FREE_STAFF_LIMIT, Feature } from '../tiers';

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

  it('should apply league management and the registration form to organizations only', () => {
    expect(PLAN_CHANGE_COPY[Feature.LEAGUE_MANAGEMENT].appliesTo).toEqual(['organization']);
    expect(PLAN_CHANGE_COPY[Feature.CUSTOM_REGISTRATION_FORM].appliesTo).toEqual(['organization']);
    for (const { key } of FEATURE_CATALOG) {
      if (key === Feature.LEAGUE_MANAGEMENT || key === Feature.CUSTOM_REGISTRATION_FORM) continue;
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
      expect(FREE_STAFF_LIMIT).toBe(3);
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
      expect(data({ documents: 1 })).toContain('1 document');
      expect(data({ documents: 1 })).not.toContain('documents');
      expect(data({ documents: 3 })).toContain('3 documents');
      expect(data({ documents: 0 })).not.toMatch(/\d/);
      expect(data({})).not.toMatch(/\d/);
    });

    it('should show message and channel counts with correct plurals', () => {
      expect(PLAN_CHANGE_COPY[Feature.ANNOUNCEMENT_CHANNELS].data({ announcements: 1 })).toContain('1 message');
      expect(PLAN_CHANGE_COPY[Feature.ANNOUNCEMENT_CHANNELS].data({ announcements: 4 })).toContain('4 messages');
      expect(PLAN_CHANGE_COPY[Feature.ANNOUNCEMENT_CHANNELS].data({ announcements: 0 })).not.toMatch(/\d/);
      expect(PLAN_CHANGE_COPY[Feature.TOPIC_CHANNELS].data({ topicChannels: 1 })).toContain('1 channel');
      expect(PLAN_CHANGE_COPY[Feature.TOPIC_CHANNELS].data({ topicChannels: 2 })).toContain('2 channels');
    });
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

    it('should speak of teams for an organization and the team for a team', () => {
      const pitch = PLAN_CHANGE_COPY[Feature.PITCH_TYPE_LOCATION];
      expect(pitch.loss('team', {})).toContain('your team');
      expect(pitch.loss('organization', {})).toContain('teams');
    });
  });
});

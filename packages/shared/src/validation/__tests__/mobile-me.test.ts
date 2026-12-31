import { Feature, SubscriptionTier } from '../../constants/tiers';
import { meResponseSchema, meTeamMembershipSchema } from '../mobile-me';

const payload = {
  apiVersion: 1,
  user: { id: 'u1', email: 'coach@example.com', firstName: 'Pat', lastName: null },
  memberships: [
    {
      teamId: 't1',
      teamName: 'Huskies',
      organization: null,
      role: 'head_coach',
      playerId: null,
      isTournamentTeam: false,
      tier: 'starter',
      features: ['direct_messages', 'a_feature_from_a_newer_web'],
    },
  ],
  leagueRoles: [{ leagueId: 'l1', leagueName: 'Metro', leagueSlug: null, role: 'league_manager' }],
};

describe('meResponseSchema', () => {
  it('should parse a valid payload and drop features this app does not know', () => {
    const parsed = meResponseSchema.parse(payload);

    expect(parsed.memberships[0].tier).toBe(SubscriptionTier.STARTER);
    expect(parsed.memberships[0].features).toEqual([Feature.DIRECT_MESSAGES]);
  });

  it("should keep a team's logo, and read one an older web leaves out as absent", () => {
    const withLogo = meResponseSchema.parse({
      ...payload,
      memberships: [{ ...payload.memberships[0], logoUrl: 'https://cdn.example.com/huskies.png' }],
    });
    expect(withLogo.memberships[0].logoUrl).toBe('https://cdn.example.com/huskies.png');

    // The base payload has no logoUrl: an older web deploy still parses, tier and features intact.
    const fromOlderWeb = meResponseSchema.parse(payload);
    expect(fromOlderWeb.memberships[0].logoUrl).toBeUndefined();
    expect(fromOlderWeb.memberships[0].tier).toBe(SubscriptionTier.STARTER);
    expect(fromOlderWeb.memberships[0].features).toEqual([Feature.DIRECT_MESSAGES]);
  });

  it('should reject an unknown tier or league role', () => {
    expect(meResponseSchema.safeParse({
      ...payload,
      memberships: [{ ...payload.memberships[0], tier: 'platinum' }],
    }).success).toBe(false);
    expect(meResponseSchema.safeParse({
      ...payload,
      leagueRoles: [{ ...payload.leagueRoles[0], role: 'owner' }],
    }).success).toBe(false);
  });

  it('should parse with and without the app version fields', () => {
    expect(meResponseSchema.parse(payload).minSupportedAppVersion).toBeUndefined();
    const parsed = meResponseSchema.parse({
      ...payload,
      minSupportedAppVersion: '1.0.0',
      appUpdateUrl: 'itms-beta://',
    });
    expect(parsed.minSupportedAppVersion).toBe('1.0.0');
    expect(parsed.appUpdateUrl).toBe('itms-beta://');
  });

  it('should ignore unknown top-level keys so the web can extend the payload', () => {
    const parsed = meResponseSchema.parse({ ...payload, somethingNew: true });

    expect(parsed).not.toHaveProperty('somethingNew');
  });
});

describe('meTeamMembershipSchema plan', () => {
  const membership = payload.memberships[0];

  it('should keep tier to the names installed apps accept and carry the real plan beside it', () => {
    const parsed = meTeamMembershipSchema.parse({ ...membership, tier: 'pro', plan: 'all_star' });
    expect(parsed).toMatchObject({ tier: 'pro', plan: 'all_star' });
    expect(meTeamMembershipSchema.safeParse({ ...membership, tier: 'all_star' }).success).toBe(false);
  });

  it('should drop a plan name it does not know instead of failing', () => {
    expect(meTeamMembershipSchema.parse({ ...membership, plan: 'dynasty' }).plan).toBeUndefined();
  });
});

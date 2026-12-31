import type { SupabaseClient } from '@supabase/supabase-js';
import {
  Feature,
  MIN_SUPPORTED_MOBILE_VERSION,
  MOBILE_APP_UPDATE_URL,
  SubscriptionTier,
  meResponseSchema,
} from '@baseball/shared';
import { loadMe } from '../load-me';

const mockResolveTeamTier = jest.fn();
const mockLoadFeatures = jest.fn();
const mockEntityPlans = jest.fn();
const mockHeal = jest.fn();
const mockEnsureChannels = jest.fn();

jest.mock('@/lib/team-tier', () => ({
  resolveTeamTier: (...args: unknown[]) => mockResolveTeamTier(...args),
}));
jest.mock('@/lib/features/effective-features', () => ({
  loadFeaturesWithTier: (...args: unknown[]) => mockLoadFeatures(...args),
}));
jest.mock('@/lib/services/plan-features/entity-features', () => ({
  readEntityPlans: (...args: unknown[]) => mockEntityPlans(...args),
}));
jest.mock('@/lib/membership-self-heal', () => ({
  healMissingTeamMembership: (...args: unknown[]) => mockHeal(...args),
  ensureChannelMembership: (...args: unknown[]) => mockEnsureChannels(...args),
}));

type TableResults = Record<string, Array<{ data: unknown; error?: { message: string } | null }>>;

/**
 * A chainable stand-in for the Supabase query builder. Each `from(table)`
 * consumes the next queued result for that table, whatever filters are
 * chained onto it.
 */
function fakeDb(results: TableResults) {
  const calls: string[] = [];
  const db = {
    from(table: string) {
      calls.push(table);
      const queue = results[table] ?? [];
      const result = queue.length > 1 ? queue.shift()! : queue[0] ?? { data: null };
      const settled = Promise.resolve({ data: result.data, error: result.error ?? null });
      const builder: Record<string, unknown> = {
        then: settled.then.bind(settled),
        maybeSingle: () => settled,
      };
      for (const method of ['select', 'eq', 'in', 'is', 'limit']) builder[method] = () => builder;
      return builder;
    },
  };
  return { db: db as unknown as SupabaseClient, calls };
}

const USER = { id: 'user-1', email: 'coach@example.com' };

beforeEach(() => {
  jest.clearAllMocks();
  mockResolveTeamTier.mockResolvedValue(SubscriptionTier.FREE);
  mockLoadFeatures.mockResolvedValue(new Map());
  mockEntityPlans.mockResolvedValue(new Map());
});

describe('loadMe', () => {
  it('should return memberships with player ids, tournament flags, tiers and features', async () => {
    mockLoadFeatures.mockResolvedValue(
      new Map([
        ['team-a', { features: new Set([Feature.LEAGUE_MANAGEMENT]), tier: SubscriptionTier.PRO }],
        ['team-b', { features: new Set(), tier: SubscriptionTier.FREE }],
      ]),
    );
    const { db } = fakeDb({
      team_members: [{
        data: [
          { team_id: 'team-a', role: 'head_coach', teams: { name: 'Huskies', organization: 'North HS', logo_url: 'https://cdn.example.com/huskies.png' } },
          { team_id: 'team-b', role: 'player', teams: [{ name: 'Summer Classic', organization: null }] },
        ],
      }],
      players: [{ data: [{ id: 'player-9', team_id: 'team-b' }] }],
      tournament_teams: [{ data: [{ team_id: 'team-b' }] }],
      league_staff: [{
        data: [{ league_id: 'league-1', role: 'league_admin', leagues: { name: 'Metro League', slug: 'metro' } }],
      }],
      user_profiles: [{ data: { first_name: 'Pat', last_name: 'Lee' } }],
    });

    const me = await loadMe(db, USER);

    expect(me.memberships).toEqual([
      {
        teamId: 'team-a', teamName: 'Huskies', organization: 'North HS', role: 'head_coach',
        logoUrl: 'https://cdn.example.com/huskies.png', playerId: null, isTournamentTeam: false, tier: SubscriptionTier.PRO, plan: SubscriptionTier.PRO,
        features: [Feature.LEAGUE_MANAGEMENT],
      },
      {
        teamId: 'team-b', teamName: 'Summer Classic', organization: null, role: 'player',
        logoUrl: null, playerId: 'player-9', isTournamentTeam: true, tier: SubscriptionTier.FREE, plan: SubscriptionTier.FREE, features: [],
      },
    ]);
    expect(me.leagueRoles).toEqual([
      { leagueId: 'league-1', leagueName: 'Metro League', leagueSlug: 'metro', role: 'league_admin' },
    ]);
    expect(me.user).toEqual({ id: 'user-1', email: 'coach@example.com', firstName: 'Pat', lastName: 'Lee' });
    expect(me.minSupportedAppVersion).toBe(MIN_SUPPORTED_MOBILE_VERSION);
    expect(me.appUpdateUrl).toBe(MOBILE_APP_UPDATE_URL);
    expect(mockHeal).not.toHaveBeenCalled();
    expect(mockEnsureChannels).toHaveBeenCalledWith(db, 'user-1', ['team-a', 'team-b']);
    // The payload satisfies the contract the mobile app parses it with.
    expect(meResponseSchema.parse(me)).toEqual(me);
  });

  it('should say whose plan a tournament-only team is on, asking only about those teams', async () => {
    const rows = {
      team_members: [{ data: ['regular', 'cup', 'paid-cup'].map((id) => ({ team_id: id, role: 'assistant_coach', teams: { name: id, organization: null } })) }],
      tournament_teams: [{ data: [{ team_id: 'cup' }, { team_id: 'paid-cup' }] }],
    };
    mockEntityPlans.mockResolvedValue(new Map([['cup', { source_entity_type: 'tournament' }], ['paid-cup', { source_entity_type: 'team' }]]));
    const { db } = fakeDb(rows);
    const me = await loadMe(db, USER);
    expect(me.memberships.map((m) => m.planSource)).toEqual([undefined, 'tournament', 'team']);
    expect(mockEntityPlans).toHaveBeenCalledWith(db, 'team', ['cup', 'paid-cup']);
    expect(meResponseSchema.parse(me)).toEqual(me);

    // A failed read leaves it out rather than failing sign-in.
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    mockEntityPlans.mockRejectedValue(new Error('boom'));
    const unread = await loadMe(fakeDb(rows).db, USER);
    expect(unread.memberships.every((m) => !('planSource' in m))).toBe(true);
    warn.mockRestore();
  });

  it('returns the organizations the user administers', async () => {
    const { db } = fakeDb({
      team_members: [{ data: [{ team_id: 'team-a', role: 'head_coach', teams: { name: 'Huskies', organization: null } }] }],
      organization_staff: [{
        data: [{ organizations: { id: 'org-1', name: 'Boise Little League', slug: 'boise-little-league' } }],
      }],
    });

    const me = await loadMe(db, USER);

    expect(me.organizationRoles).toEqual([
      { organizationId: 'org-1', organizationName: 'Boise Little League', organizationSlug: 'boise-little-league' },
    ]);
    expect(meResponseSchema.parse(me)).toEqual(me);
  });

  it('leaves the organization roles out when the organization read fails', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { db } = fakeDb({
      team_members: [{ data: [{ team_id: 'team-a', role: 'head_coach', teams: { name: 'Huskies', organization: null } }] }],
      organization_staff: [{ data: null, error: { message: 'boom' } }],
    });

    const me = await loadMe(db, USER);

    expect(me).not.toHaveProperty('organizationRoles');
    expect(meResponseSchema.parse(me)).toEqual(me);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('should send All-Star as tier pro, which installed apps accept, with the real plan beside it', async () => {
    mockLoadFeatures.mockResolvedValue(
      new Map([['team-a', { features: new Set(), tier: SubscriptionTier.ALL_STAR }]]),
    );
    const { db } = fakeDb({
      team_members: [{ data: [{ team_id: 'team-a', role: 'head_coach', teams: { name: 'Huskies', organization: null } }] }],
    });

    const me = await loadMe(db, USER);

    expect(me.memberships[0]).toMatchObject({ tier: 'pro', plan: 'all_star' });
    expect(meResponseSchema.parse(me)).toEqual(me);
  });

  it('should self-heal a user with no memberships and return the healed team', async () => {
    mockHeal.mockResolvedValue({ id: 'team-a' });
    const { db } = fakeDb({
      team_members: [
        { data: [] },
        { data: [{ team_id: 'team-a', role: 'parent', teams: { name: 'Huskies', organization: null } }] },
      ],
      user_profiles: [{ data: { is_platform_admin: false } }],
      player_profiles: [{ data: null }],
    });

    const me = await loadMe(db, USER);

    expect(mockHeal).toHaveBeenCalledWith(db, USER);
    expect(me.memberships.map((m) => m.teamId)).toEqual(['team-a']);
  });

  it('should not self-heal platform admins', async () => {
    const { db } = fakeDb({
      team_members: [{ data: [] }],
      user_profiles: [{ data: { is_platform_admin: true } }],
    });

    const me = await loadMe(db, USER);

    expect(mockHeal).not.toHaveBeenCalled();
    expect(me.memberships).toEqual([]);
  });

  // A rostered player covered by their team's plan may create a recruiting
  // profile; it must not stop their membership being healed. Healing finds
  // nothing for a self-signup player (no team created, no invitation).
  it('should self-heal a user who has a recruiting profile', async () => {
    mockHeal.mockResolvedValue(undefined);
    const { db } = fakeDb({
      team_members: [{ data: [] }],
      user_profiles: [{ data: { is_platform_admin: false } }],
      player_profiles: [{ data: { user_id: USER } }],
    });

    await loadMe(db, USER);

    expect(mockHeal).toHaveBeenCalledWith(db, USER);
  });

  it('should send a team the features an override grants beyond its tier', async () => {
    mockLoadFeatures.mockResolvedValue(
      new Map([['team-a', { features: new Set([Feature.OPPONENT_TRACKING]), tier: SubscriptionTier.STARTER }]]),
    );
    const { db } = fakeDb({
      team_members: [{ data: [{ team_id: 'team-a', role: 'head_coach', teams: { name: 'Huskies', organization: null } }] }],
    });

    const me = await loadMe(db, USER);

    expect(mockLoadFeatures).toHaveBeenCalledWith(db, 'team', ['team-a']);
    expect(me.memberships[0].tier).toBe(SubscriptionTier.STARTER);
    expect(me.memberships[0].features).toContain(Feature.OPPONENT_TRACKING);
    expect(mockResolveTeamTier).not.toHaveBeenCalled();
  });

  it('should take the tier from the TS resolver only for a team whose features fell back', async () => {
    mockResolveTeamTier.mockResolvedValue(SubscriptionTier.STARTER);
    mockLoadFeatures.mockResolvedValue(
      new Map([
        ['team-a', { features: new Set([Feature.OPPONENT_TRACKING]), tier: SubscriptionTier.PRO }],
        ['team-b', { features: new Set(), tier: null }],
      ]),
    );
    const { db } = fakeDb({
      team_members: [{
        data: [
          { team_id: 'team-a', role: 'head_coach', teams: { name: 'A', organization: null } },
          { team_id: 'team-b', role: 'head_coach', teams: { name: 'B', organization: null } },
        ],
      }],
    });

    const me = await loadMe(db, USER);

    expect(me.memberships.map((m) => m.tier)).toEqual([SubscriptionTier.PRO, SubscriptionTier.STARTER]);
    expect(mockResolveTeamTier).toHaveBeenCalledTimes(1);
    expect(mockResolveTeamTier).toHaveBeenCalledWith(db, 'team-b');
  });

  it('should throw when memberships cannot be read', async () => {
    const { db } = fakeDb({ team_members: [{ data: null, error: { message: 'boom' } }] });

    await expect(loadMe(db, USER)).rejects.toThrow('team_members read failed');
  });
});

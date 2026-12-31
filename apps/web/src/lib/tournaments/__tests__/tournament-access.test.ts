import { DEFAULT_TIER_FEATURES, SubscriptionTier } from '@baseball/shared';
import { fakeDb, type FakeResult } from '@/lib/services/__tests__/fake-db';
import { loadTournamentChoices, tournamentTeamIds } from '../tournament-access';

const mockLoadFeatures = jest.fn();
jest.mock('@/lib/features/effective-features', () => ({ loadFeatures: (...args: unknown[]) => mockLoadFeatures(...args) }));

/** The plan of each team, by id. */
function plans(tiers: Record<string, SubscriptionTier>) {
  mockLoadFeatures.mockImplementation(async (_db: unknown, _type: string, ids: string[]) =>
    new Map(ids.map((id) => [id, DEFAULT_TIER_FEATURES[tiers[id] ?? SubscriptionTier.FREE]])));
}

/** A user's coaching seats, `[teamId, role]`, and where each team's plan comes from. */
function userDb(
  seats: Array<[string, string]>,
  { admin = false, sources = {}, planRead }: { admin?: boolean; sources?: Record<string, string>; planRead?: FakeResult } = {},
) {
  return fakeDb({
    'user_profiles.select': { data: { is_platform_admin: admin } },
    'team_members.select': (call) => ({
      data: seats
        .filter(([, role]) => (call.filters.role as string[]).includes(role))
        .map(([id, role]) => ({ team_id: id, role, teams: { id, name: id, organization: null, state_code: null } })),
    }),
    'rpc.entity_plans': planRead ?? {
      data: seats.map(([id]) => ({ entity_id: id, tier: 'starter', status: 'active', source_entity_type: sources[id] ?? 'team' })),
    },
  }).db;
}

const choices = async (db: ReturnType<typeof userDb>) => {
  const { teams, canCreateTeam } = await loadTournamentChoices(db, 'u1');
  return { teams: teams.map((team) => team.id), canCreateTeam };
};

beforeEach(() => jest.clearAllMocks());

describe('tournamentTeamIds', () => {
  it('should keep only the teams whose plan includes tournaments', async () => {
    plans({ paid: SubscriptionTier.STARTER });
    expect(await tournamentTeamIds(fakeDb().db, ['free', 'paid'])).toEqual(new Set(['paid']));
  });
});

describe('loadTournamentChoices', () => {
  it('should offer the teams a coach heads that have tournaments, and a new team', async () => {
    plans({ paid: SubscriptionTier.STARTER });
    expect(await choices(userDb([['free', 'head_coach'], ['paid', 'head_coach']]))).toEqual({ teams: ['paid'], canCreateTeam: true });
  });

  it('should offer an assistant coach of a paid team only a new team', async () => {
    plans({ paid: SubscriptionTier.STARTER });
    expect(await choices(userDb([['paid', 'assistant_coach']]))).toEqual({ teams: [], canCreateTeam: true });
  });

  it('should offer a coach of only a tournament team that team, not a new one', async () => {
    plans({ cup: SubscriptionTier.STARTER });
    expect(await choices(userDb([['cup', 'head_coach']], { sources: { cup: 'tournament' } }))).toEqual({ teams: ['cup'], canCreateTeam: false });
  });

  it('should offer nothing on Free, and a new team to a platform admin', async () => {
    plans({});
    expect(await choices(userDb([['free', 'head_coach']]))).toEqual({ teams: [], canCreateTeam: false });
    expect(await choices(userDb([], { admin: true }))).toEqual({ teams: [], canCreateTeam: true });
  });

  it('should leave the decision to the database when the plan source cannot be read', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    plans({ paid: SubscriptionTier.STARTER });
    expect(await choices(userDb([['paid', 'head_coach']], { planRead: { error: { message: 'down' } } }))).toEqual({ teams: ['paid'], canCreateTeam: true });
    log.mockRestore();
  });
});

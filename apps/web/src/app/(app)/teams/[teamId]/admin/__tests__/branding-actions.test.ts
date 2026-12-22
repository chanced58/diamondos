import { Feature, SubscriptionTier } from '@baseball/shared';
import { uploadTeamBrandingAction } from '../branding-actions';
import { fakeDb } from '@/lib/services/__tests__/fake-db';

const COACH = '11111111-1111-4111-8111-111111111111';
const TEAM = '22222222-2222-4222-8222-222222222222';
const NOT_ON_PLAN = { error: "Custom branding isn't on this team's plan." };

let mockDb: ReturnType<typeof fakeDb>;
const mockStorage = {
  upload: jest.fn(),
  getPublicUrl: jest.fn(),
};
const mockCreateBucket = jest.fn();
const mockStorageFrom = jest.fn(() => mockStorage);
const mockGetUser = jest.fn();
const mockLoadFeaturesWithTier = jest.fn();

jest.mock('@supabase/supabase-js', () => ({
  createClient: () =>
    Object.assign(mockDb.db, { storage: { from: mockStorageFrom, createBucket: mockCreateBucket } }),
}));
jest.mock('@/lib/supabase/server', () => ({ createServerClient: () => ({ auth: { getUser: mockGetUser } }) }));
jest.mock('next/cache', () => ({ revalidatePath: jest.fn() }));
jest.mock('@/lib/features/effective-features', () => ({
  loadFeaturesWithTier: (...args: unknown[]) => mockLoadFeaturesWithTier(...args),
}));

/** The resolver's answer for TEAM; a null tier is the fallback used when the read failed. */
function teamResolves(features: Feature[], tier: SubscriptionTier | null = SubscriptionTier.PRO) {
  mockLoadFeaturesWithTier.mockResolvedValue(new Map([[TEAM, { features: new Set(features), tier }]]));
}

function form(fields: Record<string, string | File>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.append(key, value);
  return data;
}

const brandingForm = () =>
  form({
    teamId: TEAM,
    primaryColor: '#112233',
    secondaryColor: '#445566',
    logo: new File([new Uint8Array([1, 2, 3])], 'logo.png', { type: 'image/png' }),
  });

const teamWrites = () => mockDb.calls.filter((c) => c.table === 'teams' && c.op === 'update');

beforeEach(() => {
  jest.clearAllMocks();
  mockDb = fakeDb({ 'team_members.select': { data: { role: 'head_coach' } } });
  mockGetUser.mockResolvedValue({ data: { user: { id: COACH } } });
  mockCreateBucket.mockResolvedValue({ error: null });
  mockStorage.upload.mockResolvedValue({ error: null });
  mockStorage.getPublicUrl.mockReturnValue({ data: { publicUrl: 'https://cdn.example/logo.png' } });
});

describe('uploadTeamBrandingAction', () => {
  it('should refuse a team whose plan lacks custom branding before any upload or write', async () => {
    teamResolves([Feature.PRACTICE_PLANNING], SubscriptionTier.STARTER);

    await expect(uploadTeamBrandingAction(brandingForm())).resolves.toEqual(NOT_ON_PLAN);

    expect(mockLoadFeaturesWithTier).toHaveBeenCalledWith(mockDb.db, 'team', [TEAM]);
    expect(mockCreateBucket).not.toHaveBeenCalled();
    expect(mockStorage.upload).not.toHaveBeenCalled();
    expect(teamWrites()).toHaveLength(0);
  });

  it('should refuse a team with no features at all, as when custom branding is forced off', async () => {
    teamResolves([]);

    await expect(uploadTeamBrandingAction(form({ teamId: TEAM, primaryColor: '#112233' }))).resolves.toEqual(
      NOT_ON_PLAN,
    );
    expect(teamWrites()).toHaveLength(0);
  });

  it('should refuse a non-coach before reading the team features', async () => {
    mockDb = fakeDb({ 'team_members.select': { data: { role: 'parent' } } });

    await expect(uploadTeamBrandingAction(brandingForm())).resolves.toEqual({
      error: 'Only coaches can update team branding.',
    });
    expect(mockLoadFeaturesWithTier).not.toHaveBeenCalled();
  });

  it('should refuse when the feature lookup failed, even though the fallback includes custom branding', async () => {
    // A Pro team's default features include Custom branding, but an override may turn it off.
    teamResolves([Feature.CUSTOM_BRANDING], null);

    await expect(uploadTeamBrandingAction(brandingForm())).resolves.toEqual({
      error: "Couldn't check this team's plan. Try again.",
    });
    expect(mockCreateBucket).not.toHaveBeenCalled();
    expect(mockStorage.upload).not.toHaveBeenCalled();
    expect(teamWrites()).toHaveLength(0);
  });

  it('should refuse when the resolver has no answer for the team', async () => {
    mockLoadFeaturesWithTier.mockResolvedValue(new Map());

    await expect(uploadTeamBrandingAction(brandingForm())).resolves.toEqual({
      error: "Couldn't check this team's plan. Try again.",
    });
    expect(teamWrites()).toHaveLength(0);
  });

  it('should save the logo and colors when the team has custom branding', async () => {
    teamResolves([Feature.CUSTOM_BRANDING]);

    await expect(uploadTeamBrandingAction(brandingForm())).resolves.toBeNull();

    expect(mockStorage.upload).toHaveBeenCalledTimes(1);
    expect(teamWrites()).toHaveLength(2);
    expect(teamWrites()[1].payload).toMatchObject({ primary_color: '#112233', secondary_color: '#445566' });
    // A form without the field leaves the saved mascot alone.
    expect(teamWrites()[1].payload).not.toHaveProperty('mascot');
  });

  it('should save a tidied mascot without touching the colors', async () => {
    teamResolves([Feature.CUSTOM_BRANDING]);

    await expect(uploadTeamBrandingAction(form({ teamId: TEAM, mascot: '  Fighting   Huskies ' }))).resolves.toBeNull();

    expect(teamWrites()).toHaveLength(1);
    expect(teamWrites()[0].payload).toMatchObject({ mascot: 'Fighting Huskies' });
    expect(teamWrites()[0].payload).not.toHaveProperty('primary_color');
  });

  it('should clear the mascot when it is blank', async () => {
    teamResolves([Feature.CUSTOM_BRANDING]);

    await expect(uploadTeamBrandingAction(form({ teamId: TEAM, mascot: ' ' }))).resolves.toBeNull();
    expect(teamWrites()[0].payload).toMatchObject({ mascot: null });
  });

  it('should refuse a mascot that is too long before any write', async () => {
    teamResolves([Feature.CUSTOM_BRANDING]);

    await expect(uploadTeamBrandingAction(form({ teamId: TEAM, mascot: 'x'.repeat(41) }))).resolves.toEqual({
      error: 'Keep the mascot to 40 characters or fewer.',
    });
    expect(teamWrites()).toHaveLength(0);
  });
});

import { Feature } from '@baseball/shared';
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
const mockLoadTeamFeatures = jest.fn();

jest.mock('@supabase/supabase-js', () => ({
  createClient: () =>
    Object.assign(mockDb.db, { storage: { from: mockStorageFrom, createBucket: mockCreateBucket } }),
}));
jest.mock('@/lib/supabase/server', () => ({ createServerClient: () => ({ auth: { getUser: mockGetUser } }) }));
jest.mock('next/cache', () => ({ revalidatePath: jest.fn() }));
jest.mock('@/lib/features/effective-features', () => ({
  loadTeamFeatures: (...args: unknown[]) => mockLoadTeamFeatures(...args),
}));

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
    mockLoadTeamFeatures.mockResolvedValue(new Set([Feature.PRACTICE_PLANNING]));

    await expect(uploadTeamBrandingAction(brandingForm())).resolves.toEqual(NOT_ON_PLAN);

    expect(mockLoadTeamFeatures).toHaveBeenCalledWith(mockDb.db, TEAM);
    expect(mockCreateBucket).not.toHaveBeenCalled();
    expect(mockStorage.upload).not.toHaveBeenCalled();
    expect(teamWrites()).toHaveLength(0);
  });

  it('should refuse a team with no features at all, as when custom branding is forced off', async () => {
    mockLoadTeamFeatures.mockResolvedValue(new Set());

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
    expect(mockLoadTeamFeatures).not.toHaveBeenCalled();
  });

  it('should save the logo and colors when the team has custom branding', async () => {
    mockLoadTeamFeatures.mockResolvedValue(new Set([Feature.CUSTOM_BRANDING]));

    await expect(uploadTeamBrandingAction(brandingForm())).resolves.toBeNull();

    expect(mockStorage.upload).toHaveBeenCalledTimes(1);
    expect(teamWrites()).toHaveLength(2);
    expect(teamWrites()[1].payload).toMatchObject({ primary_color: '#112233', secondary_color: '#445566' });
  });
});

import { loadRecruitingProfileForEditor } from '../player-profile-load';
import { fakeDb, type FakeCall } from '../services/__tests__/fake-db';

const OWNER = '55555555-5555-4555-8555-555555555555';
const PARENT = '33333333-3333-4333-8333-333333333333';

const mockGetPlayerPro = jest.fn();
jest.mock('@/lib/player-pro', () => ({ getPlayerPro: (...args: unknown[]) => mockGetPlayerPro(...args) }));
const mockReportError = jest.fn();
jest.mock('@/lib/errors/report-error', () => ({ reportError: (...args: unknown[]) => mockReportError(...args) }));

const PROFILE = { userId: OWNER, handle: 'marcus' };

const names = (call: FakeCall) => {
  const rows: Record<string, { first_name: string; last_name: string }> = {
    [OWNER]: { first_name: 'Marcus', last_name: 'Lee' },
    [PARENT]: { first_name: 'Dana', last_name: 'Lee' },
  };
  return { data: rows[call.filters.id as string] ?? null };
};

function setup(updatedBy: string | null) {
  return fakeDb({
    'user_profiles.select': names,
    'player_profiles.select': { data: { updated_by: updatedBy, updated_at: '2026-12-09T15:00:00Z' } },
    'player_highlight_videos.select': { data: [] },
    'player_profile_photos.select': { data: [] },
  });
}

beforeEach(() => {
  mockReportError.mockReset();
  mockGetPlayerPro.mockReset();
  mockGetPlayerPro.mockResolvedValue({ isPro: true, source: 'own', sourceName: null, graceUntil: null, profile: PROFILE });
});

describe('loadRecruitingProfileForEditor', () => {
  it('should load the owner’s profile, media, Pro status and name', async () => {
    const { db, calls } = setup(OWNER);
    const result = await loadRecruitingProfileForEditor(db, OWNER);
    expect(mockGetPlayerPro).toHaveBeenCalledWith(OWNER);
    expect(result).toMatchObject({ profile: PROFILE, highlights: [], photos: [], firstName: 'Marcus', lastName: 'Lee' });
    expect(calls.find((c) => c.table === 'player_highlight_videos')!.filters).toEqual({ user_id: OWNER });
    expect(calls.find((c) => c.table === 'player_profile_photos')!.filters).toEqual({ user_id: OWNER });
  });

  it('should not name the owner as the last editor', async () => {
    expect((await loadRecruitingProfileForEditor(setup(OWNER).db, OWNER)).lastEditedBy).toBeNull();
  });

  it('should name a parent who made the last edit, with when', async () => {
    expect((await loadRecruitingProfileForEditor(setup(PARENT).db, OWNER)).lastEditedBy).toEqual({
      name: 'Dana Lee',
      at: '2026-12-09T15:00:00Z',
    });
  });

  it('should show no last editor when none was recorded', async () => {
    expect((await loadRecruitingProfileForEditor(setup(null).db, OWNER)).lastEditedBy).toBeNull();
  });

  it('should still load the page without a last editor when that read fails, and report it', async () => {
    const { db } = fakeDb({
      'user_profiles.select': names,
      'player_profiles.select': { error: { message: 'timeout' } },
      'player_highlight_videos.select': { data: [] },
      'player_profile_photos.select': { data: [] },
    });
    const result = await loadRecruitingProfileForEditor(db, OWNER);
    expect(result).toMatchObject({ profile: PROFILE, firstName: 'Marcus', lastEditedBy: null });
    expect(mockReportError).toHaveBeenCalledWith(
      'player-profile.load',
      expect.any(Error),
      expect.objectContaining({ userId: OWNER }),
    );
  });

  it('should still load the page when the last editor\'s name can\'t be read', async () => {
    const { db } = fakeDb({
      'user_profiles.select': (call) => (call.filters.id === PARENT ? { error: { message: 'timeout' } } : names(call)),
      'player_profiles.select': { data: { updated_by: PARENT, updated_at: '2026-12-09T15:00:00Z' } },
      'player_highlight_videos.select': { data: [] },
      'player_profile_photos.select': { data: [] },
    });
    expect((await loadRecruitingProfileForEditor(db, OWNER)).lastEditedBy).toBeNull();
    expect(mockReportError).toHaveBeenCalledWith('player-profile.load', expect.any(Error), expect.objectContaining({ userId: OWNER }));
  });

  it('should skip the media reads when there is no profile yet', async () => {
    mockGetPlayerPro.mockResolvedValue({ isPro: true, source: 'roster', sourceName: 'Tigers', graceUntil: null, profile: null });
    const { db, calls } = setup(null);
    const result = await loadRecruitingProfileForEditor(db, OWNER);
    expect(result).toMatchObject({ profile: null, highlights: [], photos: [], lastEditedBy: null, firstName: 'Marcus' });
    expect(calls.some((c) => c.table === 'player_highlight_videos' || c.table === 'player_profiles')).toBe(false);
  });
});

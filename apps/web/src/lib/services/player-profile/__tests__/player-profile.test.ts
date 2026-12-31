import { fakeDb, type FakeCall, type FakeResult, type FakeResultFor } from '@/lib/services/__tests__/fake-db';
import {
  createPlayerProfile,
  loadPlayerCareerStats,
  loadPlayerProfile,
  setPlayerProfileVisibility,
  updatePlayerProfile,
} from '../player-profile';

const PLAYER = '11111111-1111-4111-8111-111111111111';
const PARENT = '33333333-3333-4333-8333-333333333333';
const UPDATED_AT = '2026-12-01T00:00:00.123456+00:00';

const ROW = {
  user_id: PLAYER, handle: 'sam', is_public: false, visibility: 'private', field_visibility: null, headline: 'SS', bio: null,
  profile_photo_url: null, height_inches: 73, weight_lbs: null, gpa: '3.50', sat_score: null, act_score: null, target_majors: [],
  sixty_yard_dash_seconds: null, exit_velocity_mph: null, pitch_velocity_mph: null, pop_time_seconds: null, achievements: [],
  created_at: UPDATED_AT, updated_at: UPDATED_AT,
};

const mockCanEdit = jest.fn();
const mockLoadCareerStats = jest.fn();
const mockReportError = jest.fn();
jest.mock('@/lib/player-profile-access', () => ({ canEditRecruitingProfile: (...args: unknown[]) => mockCanEdit(...args) }));
jest.mock('@/lib/stats/load-career-stats', () => ({ loadCareerStats: (...args: unknown[]) => mockLoadCareerStats(...args) }));
jest.mock('@/lib/errors/report-error', () => ({ reportError: (...args: unknown[]) => mockReportError(...args) }));

const pro = (isPro: boolean, extra: object = {}) => ({
  'rpc.player_pro_status': {
    data: [{ user_id: PLAYER, is_pro: isPro, source: isPro ? 'roster' : 'none', source_name: isPro ? 'Hawks' : null, grace_until: null, ...extra }],
  },
});

function setUp(results: Record<string, FakeResult | FakeResult[] | FakeResultFor>) {
  const fake = fakeDb(results);
  const storage = { from: () => ({ getPublicUrl: (path: string) => ({ data: { publicUrl: `https://cdn/${path}` } }) }) };
  const writes = () => fake.calls.filter((c: FakeCall) => c.op !== 'select');
  return { db: Object.assign(fake.db, { storage }) as never, calls: fake.calls, writes };
}

beforeEach(() => {
  jest.clearAllMocks();
  process.env.NEXT_PUBLIC_APP_URL = 'https://app.test';
  mockCanEdit.mockResolvedValue(true);
});

describe('loadPlayerProfile', () => {
  it('should return the profile with its Pro label, photo addresses and shareable link', async () => {
    const { db } = setUp({
      ...pro(true),
      'player_profiles.select': { data: ROW },
      'user_profiles.select': { data: { first_name: 'Sam', last_name: "O'Neil" } },
      'player_highlight_videos.select': { data: [{ id: 'h1', user_id: PLAYER, title: 'HR', url: 'https://youtu.be/x', provider: 'youtube', sort_order: 0, created_at: UPDATED_AT }] },
      'player_profile_photos.select': { data: [{ id: 'p1', user_id: PLAYER, storage_path: 'a/1.png', caption: null, sort_order: 0, created_at: UPDATED_AT }] },
    });
    const result = await loadPlayerProfile(db, PLAYER, { playerUserId: PLAYER });
    expect(result).toMatchObject({
      ok: true,
      data: {
        profile: { handle: 'sam', gpa: 3.5, updatedAt: UPDATED_AT },
        highlights: [{ id: 'h1', title: 'HR', url: 'https://youtu.be/x' }],
        photos: [{ id: 'p1', url: 'https://cdn/a/1.png', caption: null }],
        pro: { isPro: true, label: 'Player Pro · Included with Hawks', note: null },
        suggestedHandle: 'samoneil',
        publicUrl: 'https://app.test/p/sam',
      },
    });
  });

  it('should answer no profile for a player who has none', async () => {
    const { db } = setUp({ ...pro(false), 'player_profiles.select': { data: null } });
    expect(await loadPlayerProfile(db, PLAYER, { playerUserId: PLAYER })).toMatchObject({
      ok: true, data: { profile: null, pro: { isPro: false }, publicUrl: null },
    });
  });

  it.each([
    ['the Pro status', { 'rpc.player_pro_status': { error: { message: 'down' } }, 'player_profiles.select': { data: ROW } }],
    ['the profile', { ...pro(true), 'player_profiles.select': { error: { message: 'down' } } }],
  ])('should fail, not answer "no profile", when %s can’t be read', async (_what, results) => {
    const { db } = setUp(results);
    expect(await loadPlayerProfile(db, PLAYER, { playerUserId: PLAYER })).toMatchObject({ ok: false, code: 'failed' });
    expect(mockReportError).toHaveBeenCalledWith('player-profile.load', expect.anything(), expect.anything());
  });
});

describe('access', () => {
  it('should refuse a stranger everything without reading or writing', async () => {
    mockCanEdit.mockResolvedValue(false);
    const { db, calls } = setUp({});
    const refused = { ok: false, code: 'forbidden', error: "You can't edit this profile." };
    expect(await loadPlayerProfile(db, PARENT, { playerUserId: PLAYER })).toEqual(refused);
    expect(await loadPlayerCareerStats(db, PARENT, { playerUserId: PLAYER })).toEqual(refused);
    expect(await createPlayerProfile(db, PARENT, { playerUserId: PLAYER, handle: 'sam' })).toEqual(refused);
    expect(await updatePlayerProfile(db, PARENT, { playerUserId: PLAYER, bio: 'x' })).toEqual(refused);
    expect(await setPlayerProfileVisibility(db, PARENT, { playerUserId: PLAYER, isPublic: false })).toEqual(refused);
    expect(calls).toHaveLength(0);
    expect(mockLoadCareerStats).not.toHaveBeenCalled();
  });
});

describe('updatePlayerProfile', () => {
  it('should write only the sent fields of an unchanged row, naming a parent as the editor', async () => {
    const { db, writes } = setUp({ 'player_profiles.select': { data: ROW }, 'player_profiles.update': { data: ROW } });
    const input = { playerUserId: PLAYER, expectedUpdatedAt: UPDATED_AT, bio: 'Hi', gpa: null };
    expect(await updatePlayerProfile(db, PARENT, input)).toEqual({ ok: true, data: { userId: PLAYER } });
    expect(writes()).toHaveLength(1);
    expect(writes()[0]).toMatchObject({ op: 'update', filters: { user_id: PLAYER, updated_at: UPDATED_AT } });
    expect(writes()[0]!.payload).toEqual({ bio: 'Hi', gpa: null, updated_by: PARENT });
  });

  it('should refuse a save when the profile changed since it was opened', async () => {
    const { db } = setUp({ 'player_profiles.select': { data: ROW }, 'player_profiles.update': { data: null } });
    expect(await updatePlayerProfile(db, PLAYER, { playerUserId: PLAYER, expectedUpdatedAt: 'older', bio: 'Hi' })).toEqual({
      ok: false, code: 'conflict', error: 'This changed since you opened it. Reload and try again.',
    });
  });

  it('should not create a profile, even for the player, unless the web form asks to', async () => {
    const missing = setUp({ 'player_profiles.select': { data: null } });
    expect(await updatePlayerProfile(missing.db, PLAYER, { playerUserId: PLAYER, handle: 'sam' })).toMatchObject({
      ok: false, code: 'not_found', error: 'Create the profile first.',
    });
    expect(missing.writes()).toHaveLength(0);
  });

  it('should refuse a handle someone else has, also when they took it meanwhile', async () => {
    const taken = setUp({ 'player_profiles.select': [{ data: ROW }, { data: { user_id: PARENT } }] });
    const refusal = { ok: false, code: 'conflict', error: 'That handle is already taken.' };
    expect(await updatePlayerProfile(taken.db, PLAYER, { playerUserId: PLAYER, handle: 'pat' })).toEqual(refusal);
    expect(taken.writes()).toHaveLength(0);

    const raced = setUp({
      'player_profiles.select': [{ data: ROW }, { data: null }],
      'player_profiles.update': { error: { code: '23505', message: 'duplicate' } },
    });
    expect(await updatePlayerProfile(raced.db, PLAYER, { playerUserId: PLAYER, handle: 'pat' })).toEqual(refusal);
  });
});

describe('createPlayerProfile', () => {
  it('should create a private profile for a Pro player and refuse one without Pro', async () => {
    const covered = setUp({ ...pro(true), 'player_profiles.select': { data: null } });
    expect(await createPlayerProfile(covered.db, PLAYER, { playerUserId: PLAYER, handle: 'Sam' })).toMatchObject({ ok: true });
    expect(covered.writes()[0]).toMatchObject({ op: 'insert', payload: { user_id: PLAYER, handle: 'sam', visibility: 'private' } });

    const free = setUp(pro(false));
    expect(await createPlayerProfile(free.db, PLAYER, { playerUserId: PLAYER, handle: 'sam' })).toMatchObject({ ok: false });
    expect(free.writes()).toHaveLength(0);
  });
});

describe('setPlayerProfileVisibility', () => {
  it('should publish with Pro only', async () => {
    const covered = setUp({ ...pro(true), 'player_profiles.update': { data: ROW } });
    expect(await setPlayerProfileVisibility(covered.db, PLAYER, { playerUserId: PLAYER, isPublic: true })).toMatchObject({ ok: true });
    expect(covered.writes()[0]!.payload).toMatchObject({ visibility: 'public', is_public: true });

    const free = setUp(pro(false));
    expect(await setPlayerProfileVisibility(free.db, PLAYER, { playerUserId: PLAYER, isPublic: true })).toMatchObject({
      code: 'forbidden', error: 'Publishing publicly requires a Player Pro subscription.',
    });
    expect(free.writes()).toHaveLength(0);
  });

  it('should make a profile private without Pro', async () => {
    const { db, writes } = setUp({ ...pro(false), 'player_profiles.update': { data: ROW } });
    expect(await setPlayerProfileVisibility(db, PLAYER, { playerUserId: PLAYER, isPublic: false })).toMatchObject({ ok: true });
    expect(writes()[0]!.payload).toMatchObject({ visibility: 'private', is_public: false });
  });

  it('should fail, not say Pro is missing, when the Pro status can’t be read', async () => {
    const { db } = setUp({ 'rpc.player_pro_status': { error: { message: 'down' } } });
    expect(await setPlayerProfileVisibility(db, PLAYER, { playerUserId: PLAYER, isPublic: true })).toMatchObject({ code: 'failed' });
  });
});

describe('loadPlayerCareerStats', () => {
  it('should answer nothing for a player in no scored game', async () => {
    mockLoadCareerStats.mockResolvedValue({ career: null, seasons: [], imported: [] });
    expect(await loadPlayerCareerStats(setUp({}).db, PLAYER, { playerUserId: PLAYER })).toEqual({
      ok: true, data: { career: null, seasons: [], imported: [] },
    });
  });

  it('should send imported seasons of a player in no scored game', async () => {
    const imported = [{ key: 'p1|2024', playerName: 'Sam', seasonYear: 2024, seasonLabel: 'Fall', batting: null, pitching: null }];
    mockLoadCareerStats.mockResolvedValue({ career: null, seasons: [], imported });
    expect(await loadPlayerCareerStats(setUp({}).db, PLAYER, { playerUserId: PLAYER })).toMatchObject({
      ok: true, data: { career: null, imported: [{ title: 'Sam', subtitle: 'Fall · Imported' }] },
    });
  });

  it('should send formatted lines by season', async () => {
    const batting = { avg: NaN, obp: 1, slg: NaN, ops: NaN, gamesAppeared: 1, plateAppearances: 1, atBats: 0, hits: 0, doubles: 0, triples: 0, homeRuns: 0, rbi: 0, walks: 1, strikeouts: 0, kPct: 0, woba: 0.69 };
    mockLoadCareerStats.mockResolvedValue({
      career: { batting, pitching: null },
      seasons: [{ key: 's1', teamName: 'Hawks', seasonName: 'Fall 2026', batting, pitching: null }],
      imported: [],
    });
    const result = await loadPlayerCareerStats(setUp({}).db, PLAYER, { playerUserId: PLAYER });
    if (!result.ok) throw new Error(result.error);
    expect(result.data.career?.batting?.[0]).toEqual({ label: 'AVG', value: '---' });
    expect(result.data.seasons[0]).toMatchObject({ title: 'Hawks', subtitle: 'Fall 2026', pitching: null });
  });
});

import {
  addHighlightAction,
  createPlayerProfileAction,
  deleteGalleryPhotoAction,
  deleteHighlightAction,
  togglePublicAction,
  updateProfileAction,
  uploadGalleryPhotoAction,
  uploadProfilePhotoAction,
} from '../actions';
import { fakeDb, type FakeCall } from '@/lib/services/__tests__/fake-db';

const SELF = '11111111-1111-4111-8111-111111111111';
const PARENT = '33333333-3333-4333-8333-333333333333';
const OWNER = '55555555-5555-4555-8555-555555555555';
const HIGHLIGHT = '77777777-7777-4777-8777-777777777777';
const PHOTO = '88888888-8888-4888-8888-888888888888';
const CANNOT_EDIT = { error: "You can't edit this profile." };

const PROFILE_ROW = {
  user_id: OWNER,
  handle: 'marcus',
  is_public: false,
  visibility: 'private',
  headline: 'SS',
  bio: null,
  profile_photo_url: null,
  height_inches: null,
  weight_lbs: null,
  gpa: null,
  sat_score: null,
  act_score: null,
  target_majors: [],
  sixty_yard_dash_seconds: null,
  exit_velocity_mph: null,
  pitch_velocity_mph: null,
  pop_time_seconds: null,
  achievements: [],
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
};

/** `player_pro_status` answering that the asked-for logins are Pro. */
const PRO_RPC = {
  'rpc.player_pro_status': (call: FakeCall) => ({
    data: (call.payload as { p_user_ids: string[] }).p_user_ids.map((user_id) => ({
      user_id, is_pro: true, source: 'own', source_name: null, grace_until: null,
    })),
  }),
};
const proAskedFor = () =>
  mockDb.calls.filter((c) => c.table === 'rpc.player_pro_status').flatMap((c) => (c.payload as { p_user_ids: string[] }).p_user_ids);

let mockDb: ReturnType<typeof fakeDb>;
const mockStorage = {
  upload: jest.fn(),
  remove: jest.fn(),
  getPublicUrl: jest.fn(),
};
const mockStorageFrom = jest.fn(() => mockStorage);
const mockGetUser = jest.fn();
const mockGetPlayerPro = jest.fn();
const mockCanEdit = jest.fn();

jest.mock('@supabase/supabase-js', () => ({
  createClient: () => Object.assign(mockDb.db, { storage: { from: mockStorageFrom } }),
}));
jest.mock('@/lib/supabase/server', () => ({ createServerClient: () => ({ auth: { getUser: mockGetUser } }) }));
jest.mock('next/cache', () => ({ revalidatePath: jest.fn() }));
jest.mock('@/lib/player-pro', () => ({
  PLAYER_MEDIA_BUCKET: 'player-media',
  getPlayerPro: (...args: unknown[]) => mockGetPlayerPro(...args),
}));
jest.mock('@/lib/player-profile-access', () => ({
  canEditRecruitingProfile: (...args: unknown[]) => mockCanEdit(...args),
}));

const callsOn = (table: string, op: FakeCall['op']) => mockDb.calls.filter((c) => c.table === table && c.op === op);

function signIn(userId: string) {
  mockGetUser.mockResolvedValue({ data: { user: { id: userId } } });
}

function form(fields: Record<string, string | File>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.append(key, value);
  return data;
}

const png = () => new File([new Uint8Array([1, 2, 3])], 'me.png', { type: 'image/png' });

beforeEach(() => {
  jest.clearAllMocks();
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key';
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost';
  mockDb = fakeDb({
    ...PRO_RPC,
    'player_profiles.select': [{ data: { user_id: OWNER } }],
    'player_profiles.update': { data: PROFILE_ROW },
    'player_profiles.insert': {},
    'player_highlight_videos.insert': { data: { id: HIGHLIGHT } },
    'player_highlight_videos.delete': {},
    'player_profile_photos.select': { data: { storage_path: `${OWNER}/gallery/1.png` } },
    'player_profile_photos.insert': { data: { id: PHOTO } },
    'player_profile_photos.delete': {},
  });
  mockStorage.upload.mockResolvedValue({ error: null });
  mockStorage.remove.mockResolvedValue({ error: null });
  mockStorage.getPublicUrl.mockReturnValue({ data: { publicUrl: 'https://cdn/player-media/x.png' } });
  mockGetPlayerPro.mockResolvedValue({ isPro: true, profile: null });
  mockCanEdit.mockResolvedValue(true);
});

describe('a linked parent editing a child’s profile', () => {
  beforeEach(() => signIn(PARENT));

  it('should write the owner’s row with updated_by set to the parent', async () => {
    expect(await updateProfileAction(form({ ownerUserId: OWNER, headline: 'SS · 2027' }))).toEqual({ ok: true });
    expect(mockCanEdit).toHaveBeenCalledWith(expect.anything(), PARENT, OWNER);
    const [update] = callsOn('player_profiles', 'update');
    expect(update.filters).toEqual({ user_id: OWNER });
    expect(update.payload).toMatchObject({ updated_by: PARENT, headline: 'SS · 2027' });
  });

  it('should check Pro on the owner and store the photo under the owner’s folder', async () => {
    expect(await uploadProfilePhotoAction(form({ ownerUserId: OWNER, photo: png() }))).toEqual({ ok: true });
    expect(mockGetPlayerPro).toHaveBeenCalledWith(OWNER);
    expect(mockStorage.upload.mock.calls[0][0]).toBe(`${OWNER}/profile.png`);
    const [update] = callsOn('player_profiles', 'update');
    expect(update.filters).toEqual({ user_id: OWNER });
    expect(update.payload).toMatchObject({ updated_by: PARENT, profile_photo_url: expect.stringContaining('x.png') });
    expect(update.payload).not.toHaveProperty('handle');
    expect(callsOn('player_profiles', 'upsert')).toHaveLength(0);
  });

  it('should not create the owner’s profile through a profile update', async () => {
    mockDb = fakeDb({ 'player_profiles.select': { data: null } });
    expect(await updateProfileAction(form({ ownerUserId: OWNER, handle: 'marcus', headline: 'SS' }))).toEqual({
      error: 'Create the profile first.',
    });
    expect(callsOn('player_profiles', 'update')).toHaveLength(0);
    expect(callsOn('player_profiles', 'insert')).toHaveLength(0);
    expect(callsOn('player_profiles', 'select')[0].filters).toEqual({ user_id: OWNER });
  });

  it('should use the owner id lower-cased for the check and the storage folder', async () => {
    expect(await uploadProfilePhotoAction(form({ ownerUserId: OWNER.toUpperCase(), photo: png() }))).toEqual({ ok: true });
    expect(mockCanEdit).toHaveBeenCalledWith(expect.anything(), PARENT, OWNER);
    expect(mockStorage.upload.mock.calls[0][0]).toBe(`${OWNER}/profile.png`);
  });

  it('should check Pro on the owner when publishing and record the parent as the editor', async () => {
    expect(await togglePublicAction(true, OWNER)).toEqual({ ok: true });
    expect(proAskedFor()).toEqual([OWNER]);
    const [update] = callsOn('player_profiles', 'update');
    expect(update.filters).toEqual({ user_id: OWNER });
    expect(update.payload).toMatchObject({ updated_by: PARENT, visibility: 'public', is_public: true });
    expect(update.payload).not.toHaveProperty('handle');
    expect(callsOn('player_profiles', 'upsert')).toHaveLength(0);
  });

  it('should add a highlight to the owner after checking the owner’s Pro', async () => {
    const result = await addHighlightAction(form({ ownerUserId: OWNER, title: 'HR', url: 'https://youtu.be/x' }));
    expect(result).toEqual({ ok: true });
    expect(mockGetPlayerPro).toHaveBeenCalledWith(OWNER);
    expect(callsOn('player_highlight_videos', 'insert')[0].payload).toMatchObject({ user_id: OWNER });
  });

  it('should delete a highlight only among the owner’s rows', async () => {
    expect(await deleteHighlightAction(HIGHLIGHT, OWNER)).toEqual({ ok: true });
    expect(callsOn('player_highlight_videos', 'delete')[0].filters).toEqual({ id: HIGHLIGHT, user_id: OWNER });
  });

  it('should upload a gallery photo under the owner’s folder', async () => {
    expect(await uploadGalleryPhotoAction(form({ ownerUserId: OWNER, photo: png() }))).toEqual({ ok: true });
    expect(mockGetPlayerPro).toHaveBeenCalledWith(OWNER);
    expect(mockStorage.upload.mock.calls[0][0]).toMatch(new RegExp(`^${OWNER}/gallery/\\d+\\.png$`));
    expect(callsOn('player_profile_photos', 'insert')[0].payload).toMatchObject({ user_id: OWNER });
  });

  it('should delete a gallery photo only among the owner’s rows', async () => {
    expect(await deleteGalleryPhotoAction(PHOTO, OWNER)).toEqual({ ok: true });
    expect(callsOn('player_profile_photos', 'select')[0].filters).toEqual({ id: PHOTO, user_id: OWNER });
    expect(callsOn('player_profile_photos', 'delete')[0].filters).toEqual({ id: PHOTO, user_id: OWNER });
    expect(mockStorage.remove).toHaveBeenCalledWith([`${OWNER}/gallery/1.png`]);
  });

  it('should create the owner’s profile with the owner’s Pro and the parent as the editor', async () => {
    mockDb = fakeDb({ ...PRO_RPC, 'player_profiles.select': { data: null }, 'player_profiles.insert': {} });
    expect(await createPlayerProfileAction(form({ ownerUserId: OWNER, handle: 'marcus' }))).toEqual({ ok: true });
    expect(proAskedFor()).toEqual([OWNER]);
    expect(callsOn('player_profiles', 'insert')[0].payload).toMatchObject({ user_id: OWNER, updated_by: PARENT });
  });
});

describe('an owner without Player Pro', () => {
  it('should name Player Pro, not the team plan called Pro, in every refusal', async () => {
    signIn(PARENT);
    mockGetPlayerPro.mockResolvedValue({ isPro: false, profile: null });
    const photo = form({ ownerUserId: OWNER, photo: png() });
    expect(await uploadProfilePhotoAction(photo)).toEqual({ error: 'Photo uploads require a Player Pro subscription.' });
    expect(await uploadGalleryPhotoAction(photo)).toEqual({ error: 'Gallery uploads require a Player Pro subscription.' });
    expect(await addHighlightAction(form({ ownerUserId: OWNER, title: 'HR', url: 'https://youtu.be/x' }))).toEqual({
      error: 'Highlights require a Player Pro subscription.',
    });
    expect(mockStorageFrom).not.toHaveBeenCalled();
  });
});

describe('a user who may not edit the profile', () => {
  beforeEach(() => {
    signIn(PARENT);
    mockCanEdit.mockResolvedValue(false);
  });

  it('should refuse a profile update and write nothing', async () => {
    expect(await updateProfileAction(form({ ownerUserId: OWNER, headline: 'x' }))).toEqual(CANNOT_EDIT);
    expect(callsOn('player_profiles', 'update')).toHaveLength(0);
    expect(mockGetPlayerPro).not.toHaveBeenCalled();
  });

  it('should refuse uploads without touching storage', async () => {
    expect(await uploadProfilePhotoAction(form({ ownerUserId: OWNER, photo: png() }))).toEqual(CANNOT_EDIT);
    expect(await uploadGalleryPhotoAction(form({ ownerUserId: OWNER, photo: png() }))).toEqual(CANNOT_EDIT);
    expect(mockStorageFrom).not.toHaveBeenCalled();
  });

  it('should refuse publishing, highlights, deletes and creating', async () => {
    expect(await togglePublicAction(true, OWNER)).toEqual(CANNOT_EDIT);
    expect(await addHighlightAction(form({ ownerUserId: OWNER, title: 'HR', url: 'https://youtu.be/x' }))).toEqual(CANNOT_EDIT);
    expect(await deleteHighlightAction(HIGHLIGHT, OWNER)).toEqual(CANNOT_EDIT);
    expect(await deleteGalleryPhotoAction(PHOTO, OWNER)).toEqual(CANNOT_EDIT);
    expect(await createPlayerProfileAction(form({ ownerUserId: OWNER, handle: 'marcus' }))).toEqual(CANNOT_EDIT);
    expect(mockDb.calls).toHaveLength(0);
    expect(mockStorageFrom).not.toHaveBeenCalled();
  });

  it('should refuse an owner id that is not a user id without looking it up', async () => {
    mockCanEdit.mockResolvedValue(true);
    expect(await updateProfileAction(form({ ownerUserId: 'not-a-uuid', headline: 'x' }))).toEqual(CANNOT_EDIT);
    expect(mockCanEdit).not.toHaveBeenCalled();
    expect(mockDb.calls).toHaveLength(0);
  });
});

describe('the player editing their own profile (no ownerUserId)', () => {
  beforeEach(() => signIn(SELF));

  it('should write the signed-in user’s row as before, recording them as the editor', async () => {
    mockDb = fakeDb({
      'player_profiles.select': { data: { user_id: SELF } },
      'player_profiles.update': { data: { ...PROFILE_ROW, user_id: SELF } },
    });
    expect(await updateProfileAction(form({ headline: 'CF' }))).toEqual({ ok: true });
    const [update] = callsOn('player_profiles', 'update');
    expect(update.filters).toEqual({ user_id: SELF });
    expect(update.payload).toMatchObject({ updated_by: SELF, headline: 'CF' });
  });

  it('should still let the player create their own profile through a profile update, as before', async () => {
    mockDb = fakeDb({
      'player_profiles.select': { data: null },
      'player_profiles.insert': { data: { ...PROFILE_ROW, user_id: SELF } },
    });
    expect(await updateProfileAction(form({ handle: 'marcus', headline: 'CF' }))).toEqual({ ok: true });
    expect(callsOn('player_profiles', 'insert')[0].payload).toMatchObject({ user_id: SELF, handle: 'marcus' });
  });

  it('should check Pro on the signed-in user and use their folder', async () => {
    mockDb = fakeDb({
      'player_profiles.select': { data: { user_id: SELF } },
      'player_profiles.update': { data: { ...PROFILE_ROW, user_id: SELF } },
    });
    expect(await uploadProfilePhotoAction(form({ photo: png() }))).toEqual({ ok: true });
    expect(callsOn('player_profiles', 'update')[0].filters).toEqual({ user_id: SELF });
    expect(mockGetPlayerPro).toHaveBeenCalledWith(SELF);
    expect(mockStorage.upload.mock.calls[0][0]).toBe(`${SELF}/profile.png`);
  });

  it('should publish their existing profile with an update that needs no handle', async () => {
    mockDb = fakeDb({
      ...PRO_RPC,
      'player_profiles.select': { data: { user_id: SELF } },
      'player_profiles.update': { data: { ...PROFILE_ROW, user_id: SELF } },
    });
    expect(await togglePublicAction(true)).toEqual({ ok: true });
    const [update] = callsOn('player_profiles', 'update');
    expect(update.filters).toEqual({ user_id: SELF });
    expect(update.payload).toMatchObject({ visibility: 'public', updated_by: SELF });
    expect(update.payload).not.toHaveProperty('handle');
  });

  it('should scope deletes to the signed-in user', async () => {
    expect(await deleteHighlightAction(HIGHLIGHT)).toEqual({ ok: true });
    expect(callsOn('player_highlight_videos', 'delete')[0].filters).toEqual({ id: HIGHLIGHT, user_id: SELF });
  });

  it('should keep the existing sign-in error', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null } });
    expect(await updateProfileAction(form({ headline: 'CF' }))).toEqual({ error: 'Not authenticated — please sign in.' });
  });
});

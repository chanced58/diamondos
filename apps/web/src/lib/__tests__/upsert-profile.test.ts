import { upsertProfile } from '@baseball/database';
import { fakeDb } from '@/lib/services/__tests__/fake-db';

const OWNER = '55555555-5555-4555-8555-555555555555';
const EDITOR = '33333333-3333-4333-8333-333333333333';

const PROFILE_ROW = {
  user_id: OWNER,
  handle: 'marcus',
  is_public: true,
  visibility: 'public',
  headline: null,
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

describe('upsertProfile', () => {
  it('should update an existing profile in place, scoped to the user, with no handle needed', async () => {
    const { db, calls } = fakeDb({
      'player_profiles.select': { data: { user_id: OWNER } },
      'player_profiles.update': { data: PROFILE_ROW },
    });

    const profile = await upsertProfile(db, OWNER, { visibility: 'public', updatedBy: EDITOR });

    expect(profile.handle).toBe('marcus');
    const writes = calls.filter((c) => c.table === 'player_profiles' && c.op !== 'select');
    expect(writes).toHaveLength(1);
    expect(writes[0].op).toBe('update');
    expect(writes[0].filters).toEqual({ user_id: OWNER });
    expect(writes[0].payload).toMatchObject({ visibility: 'public', is_public: true, updated_by: EDITOR });
    expect(writes[0].payload).not.toHaveProperty('handle');
    expect(writes[0].payload).not.toHaveProperty('user_id');
  });

  it('should refuse to create a profile without a handle and write nothing', async () => {
    const { db, calls } = fakeDb({ 'player_profiles.select': { data: null } });

    await expect(upsertProfile(db, OWNER, { headline: 'SS' })).rejects.toThrow('Handle is required to create a profile');
    expect(calls.filter((c) => c.op !== 'select')).toHaveLength(0);
  });

  it('should insert a new profile with its handle', async () => {
    const { db, calls } = fakeDb({
      'player_profiles.select': { data: null },
      'player_profiles.insert': { data: PROFILE_ROW },
    });

    await upsertProfile(db, OWNER, { handle: 'marcus', headline: 'SS' });

    const writes = calls.filter((c) => c.op !== 'select');
    expect(writes).toHaveLength(1);
    expect(writes[0].op).toBe('insert');
    expect(writes[0].payload).toMatchObject({ user_id: OWNER, handle: 'marcus', headline: 'SS' });
  });

  it('should pass on an error reading whether the profile exists', async () => {
    const { db, calls } = fakeDb({ 'player_profiles.select': { data: null, error: { message: 'boom' } } });

    await expect(upsertProfile(db, OWNER, { handle: 'marcus' })).rejects.toMatchObject({ message: 'boom' });
    expect(calls.filter((c) => c.op !== 'select')).toHaveLength(0);
  });
});

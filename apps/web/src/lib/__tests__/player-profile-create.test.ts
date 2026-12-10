import { createRecruitingProfile } from '../player-profile-create';
import { fakeDb } from '../services/__tests__/fake-db';

const USER = '11111111-1111-4111-8111-111111111111';

describe('createRecruitingProfile', () => {
  it('should refuse a player without Player Pro', async () => {
    const { db, calls } = fakeDb();
    expect(await createRecruitingProfile(db, USER, 'jake', false)).toEqual({
      error: 'Creating a recruiting profile requires Player Pro.',
    });
    expect(calls).toHaveLength(0);
  });

  it('should refuse a handle too short after normalizing', async () => {
    const { db } = fakeDb();
    expect(await createRecruitingProfile(db, USER, 'A!', true)).toEqual({
      error: 'Handle must be 3–32 characters using lowercase letters, numbers, hyphen, or underscore.',
    });
  });

  it('should refuse a second profile', async () => {
    const { db } = fakeDb({ 'player_profiles.select': { data: { user_id: USER } } });
    expect(await createRecruitingProfile(db, USER, 'jake', true)).toEqual({ error: 'You already have a profile.' });
  });

  it('should refuse a handle taken in another case', async () => {
    const { db } = fakeDb({ 'player_profiles.insert': { error: { code: '23505', message: 'duplicate key' } } });
    expect(await createRecruitingProfile(db, USER, 'JAKE', true)).toEqual({ error: 'That handle is already taken.' });
  });

  it('should create a private profile with the normalized handle', async () => {
    const { db, calls } = fakeDb();
    expect(await createRecruitingProfile(db, USER, ' Jake Smith ', true)).toEqual({ ok: true });
    expect(calls.find((call) => call.op === 'insert')?.payload).toEqual({
      user_id: USER,
      handle: 'jakesmith',
      visibility: 'private',
      is_public: false,
      updated_by: USER,
    });
  });

  it('should record a parent creating the profile as its editor', async () => {
    const { db, calls } = fakeDb();
    expect(await createRecruitingProfile(db, USER, 'jake', true, 'parent-1')).toEqual({ ok: true });
    expect(calls.find((call) => call.op === 'insert')?.payload).toMatchObject({ user_id: USER, updated_by: 'parent-1' });
  });

  it('should report a failed insert without the database message', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const { db } = fakeDb({ 'player_profiles.insert': { error: { code: 'XX000', message: 'internal' } } });
    expect(await createRecruitingProfile(db, USER, 'jake', true)).toEqual({
      error: 'Could not create your profile. Please try again.',
    });
  });
});

import { addPlatformAdminToTeamChannels, addToTeamChannels } from '../team-channels';
import { fakeDb } from '../services/__tests__/fake-db';

describe('addToTeamChannels', () => {
  it('should leave who is in which channel to the database', async () => {
    const { db, calls } = fakeDb();
    await addToTeamChannels(db, 'team-1', 'user-1');
    expect(calls).toEqual([
      expect.objectContaining({ table: 'rpc.sync_team_channel_membership', payload: { p_team_id: 'team-1', p_user_id: 'user-1' } }),
    ]);
  });

  it('should log a failure without failing the caller', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    const { db } = fakeDb({ 'rpc.sync_team_channel_membership': { error: { message: 'down' } } });
    await expect(addToTeamChannels(db, 'team-1', 'user-1')).resolves.toBeUndefined();
    expect(log).toHaveBeenCalled();
  });
});

describe('addPlatformAdminToTeamChannels', () => {
  it('should add them to every channel but direct ones', async () => {
    const { db, calls } = fakeDb({ 'channels.select': { data: [{ id: 'c1' }, { id: 'c2' }] } });
    await addPlatformAdminToTeamChannels(db, 'team-1', 'admin-1');
    expect(calls[0].filters).toEqual({ team_id: 'team-1', 'channel_type!=': 'direct' });
    expect(calls[1]).toMatchObject({
      table: 'channel_members',
      op: 'upsert',
      payload: [
        { channel_id: 'c1', user_id: 'admin-1', can_post: true },
        { channel_id: 'c2', user_id: 'admin-1', can_post: true },
      ],
    });
  });
});

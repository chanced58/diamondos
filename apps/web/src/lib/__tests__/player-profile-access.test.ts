import { canEditRecruitingProfile, listEditableChildProfiles } from '../player-profile-access';
import { fakeDb, type FakeCall } from '../services/__tests__/fake-db';

const TEAM = '11111111-1111-4111-8111-111111111111';
const OTHER_TEAM = '99999999-9999-4999-8999-999999999999';
const ROW = '22222222-2222-4222-8222-222222222222';
const OTHER_ROW = '44444444-4444-4444-8444-444444444444';
const PARENT = '33333333-3333-4333-8333-333333333333';
const CHILD = '55555555-5555-4555-8555-555555555555';
const SIBLING = '66666666-6666-4666-8666-666666666666';

const link = (playerId: string, teamId: string, userId: string | null, firstName = 'Marcus') => ({
  player_id: playerId,
  players: { team_id: teamId, user_id: userId, is_active: true, first_name: firstName },
});

describe('canEditRecruitingProfile', () => {
  it('should let the owner edit their own profile without a lookup', async () => {
    const { db, calls } = fakeDb();
    expect(await canEditRecruitingProfile(db, CHILD, CHILD)).toBe(true);
    expect(calls).toHaveLength(0);
  });

  it('should let a linked parent who is still on the active row’s team edit', async () => {
    const { db } = fakeDb({
      'parent_player_links.select': { data: [link(ROW, TEAM, CHILD)] },
      'player_team_memberships.select': { data: [{ player_id: ROW, team_id: TEAM }] },
      'team_members.select': { data: [{ team_id: TEAM }] },
    });
    expect(await canEditRecruitingProfile(db, PARENT, CHILD)).toBe(true);
  });

  it('should refuse a parent who was taken off the team', async () => {
    const { db } = fakeDb({
      'parent_player_links.select': { data: [link(ROW, TEAM, CHILD)] },
      'player_team_memberships.select': { data: [{ player_id: ROW, team_id: TEAM }] },
      'team_members.select': { data: [] },
    });
    expect(await canEditRecruitingProfile(db, PARENT, CHILD)).toBe(false);
  });

  it('should refuse an unrelated user', async () => {
    const { db, calls } = fakeDb({ 'parent_player_links.select': { data: [] } });
    expect(await canEditRecruitingProfile(db, PARENT, CHILD)).toBe(false);
    expect(calls.find((c) => c.table === 'parent_player_links')!.filters).toMatchObject({
      parent_user_id: PARENT,
      'players.user_id': CHILD,
    });
  });
});

describe('listEditableChildProfiles', () => {
  const memberOf = (teamIds: string[]) => (call: FakeCall) => ({
    data: ((call.filters.team_id as string[]) ?? []).filter((id) => teamIds.includes(id)).map((team_id) => ({ team_id })),
  });

  it('should list a child once even when the child has rows on two teams', async () => {
    const { db } = fakeDb({
      'parent_player_links.select': { data: [link(ROW, TEAM, CHILD), link(OTHER_ROW, OTHER_TEAM, CHILD)] },
      'player_team_memberships.select': {
        data: [
          { player_id: ROW, team_id: TEAM },
          { player_id: OTHER_ROW, team_id: OTHER_TEAM },
        ],
      },
      'team_members.select': memberOf([TEAM, OTHER_TEAM]),
    });
    expect(await listEditableChildProfiles(db, PARENT)).toEqual([{ userId: CHILD, firstName: 'Marcus' }]);
  });

  it('should leave out a child without a login', async () => {
    const { db } = fakeDb({
      'parent_player_links.select': { data: [link(ROW, TEAM, null, 'Ava'), link(OTHER_ROW, TEAM, SIBLING, 'Ben')] },
      'player_team_memberships.select': {
        data: [
          { player_id: ROW, team_id: TEAM },
          { player_id: OTHER_ROW, team_id: TEAM },
        ],
      },
      'team_members.select': memberOf([TEAM]),
    });
    expect(await listEditableChildProfiles(db, PARENT)).toEqual([{ userId: SIBLING, firstName: 'Ben' }]);
  });

  it('should leave out a child on a team the parent is no longer on', async () => {
    const { db } = fakeDb({
      'parent_player_links.select': { data: [link(ROW, TEAM, CHILD)] },
      'player_team_memberships.select': { data: [{ player_id: ROW, team_id: TEAM }] },
      'team_members.select': memberOf([]),
    });
    expect(await listEditableChildProfiles(db, PARENT)).toEqual([]);
  });

  it('should leave out a row whose roster membership ended', async () => {
    const { db } = fakeDb({
      'parent_player_links.select': { data: [link(ROW, TEAM, CHILD)] },
      'player_team_memberships.select': { data: [] },
      'team_members.select': memberOf([TEAM]),
    });
    expect(await listEditableChildProfiles(db, PARENT)).toEqual([]);
  });

  it('should not list the user’s own login as a child', async () => {
    const { db } = fakeDb({
      'parent_player_links.select': { data: [link(ROW, TEAM, PARENT)] },
      'player_team_memberships.select': { data: [{ player_id: ROW, team_id: TEAM }] },
      'team_members.select': memberOf([TEAM]),
    });
    expect(await listEditableChildProfiles(db, PARENT)).toEqual([]);
  });

  it('should only read links to active rows', async () => {
    const { db, calls } = fakeDb({ 'parent_player_links.select': { data: [] } });
    expect(await listEditableChildProfiles(db, PARENT)).toEqual([]);
    expect(calls.find((c) => c.table === 'parent_player_links')!.filters).toMatchObject({
      parent_user_id: PARENT,
      'players.is_active': true,
    });
    expect(calls.some((c) => c.table === 'team_members')).toBe(false);
  });
});

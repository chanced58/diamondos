import { addOpponentRosterPlayers } from '../opponent-roster';
import { fakeDb, type FakeResult } from '../../__tests__/fake-db';

const OPP = '11111111-1111-4111-8111-111111111111';
const LEAGUE = '44444444-4444-4444-8444-444444444444';
const P1 = '22222222-2222-4222-8222-222222222221';
const P2 = '22222222-2222-4222-8222-222222222222';
const ACTOR = '33333333-3333-4333-8333-333333333333';

const players = [
  { id: P1, firstName: 'Sam', lastName: 'Lee', jerseyNumber: '7', primaryPosition: 'shortstop', bats: 'right', throws: null },
  { id: P2, firstName: 'Al', lastName: 'Ray', jerseyNumber: '', primaryPosition: null, bats: null, throws: 'left' },
];
const input = { opponentTeamId: OPP, players };

function setup(
  opts: { team?: FakeResult; staff?: FakeResult; rpc?: { data?: unknown; error?: unknown } } = {},
) {
  const { db, calls } = fakeDb({
    'opponent_teams.select': opts.team ?? { data: { id: OPP, league_id: LEAGUE } },
    'league_staff.select': opts.staff ?? { data: { role: 'league_admin', leagues: { id: LEAGUE, name: 'L' } } },
  });
  const rpc = jest.fn().mockResolvedValue({ data: 2, error: null, ...opts.rpc });
  (db as unknown as { rpc: unknown }).rpc = rpc;
  return { db, rpc, calls };
}

beforeEach(() => {
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('addOpponentRosterPlayers', () => {
  it('should save every row for a league admin', async () => {
    const { db, rpc, calls } = setup();
    expect(await addOpponentRosterPlayers(db, ACTOR, input)).toEqual({ ok: true, data: { added: 2 } });
    expect(calls.find((c) => c.table === 'opponent_teams')?.filters).toMatchObject({ id: OPP });
    expect(rpc).toHaveBeenCalledWith('add_opponent_roster_players', {
      p_opponent_team_id: OPP,
      p_actor: ACTOR,
      p_players: [
        { id: P1, first_name: 'Sam', last_name: 'Lee', jersey_number: '7', primary_position: 'shortstop', bats: 'right', throws: null },
        { id: P2, first_name: 'Al', last_name: 'Ray', jersey_number: null, primary_position: null, bats: null, throws: 'left' },
      ],
    });
  });

  it('should refuse a league manager as forbidden', async () => {
    const { db, rpc } = setup({ staff: { data: { role: 'league_manager', leagues: { id: LEAGUE, name: 'L' } } } });
    expect(await addOpponentRosterPlayers(db, ACTOR, input)).toMatchObject({ ok: false, code: 'forbidden' });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('should answer not_found for someone with no seat', async () => {
    const { db, rpc } = setup({ staff: { data: null } });
    expect(await addOpponentRosterPlayers(db, ACTOR, input)).toMatchObject({ ok: false, code: 'not_found' });
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    ['missing team', { data: null }],
    ['team with no league', { data: { id: OPP, league_id: null } }],
  ])('should answer not_found for a %s', async (_name, team) => {
    const { db, rpc } = setup({ team });
    expect(await addOpponentRosterPlayers(db, ACTOR, input)).toEqual({ ok: false, code: 'not_found', error: 'Team not found.' });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('should fail when the team read fails', async () => {
    const { db, rpc } = setup({ team: { error: { message: 'down' } } });
    expect(await addOpponentRosterPlayers(db, ACTOR, input)).toMatchObject({ ok: false, code: 'failed' });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('should refuse invalid input', async () => {
    const { db, rpc } = setup();
    expect(await addOpponentRosterPlayers(db, ACTOR, { opponentTeamId: OPP, players: [] })).toMatchObject({ ok: false, code: 'invalid' });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('should map team_not_editable, save_id_conflict and team_not_found', async () => {
    const run = async (hint: string) =>
      addOpponentRosterPlayers(setup({ rpc: { error: { code: 'P0001', hint, message: 'x' } } }).db, ACTOR, input);
    expect(await run('team_not_editable')).toEqual({ ok: false, code: 'conflict', error: "This team's players can't be added here." });
    expect(await run('save_id_conflict')).toEqual({
      ok: false,
      code: 'conflict',
      error: 'Some of these players were already saved. Reload and check the roster.',
    });
    expect(await run('team_not_found')).toEqual({ ok: false, code: 'not_found', error: 'Team not found.' });
  });

  it.each(['40001', '40P01'])('should answer a concurrent write (%s) as conflict', async (code) => {
    const { db } = setup({ rpc: { error: { code, message: 'x' } } });
    expect(await addOpponentRosterPlayers(db, ACTOR, input)).toMatchObject({ ok: false, code: 'conflict', error: 'Someone else changed this at the same time. Try again.' });
  });

  it('should log team and actor and hide any other error', async () => {
    const { db } = setup({ rpc: { error: { code: 'XX000', message: 'boom' } } });
    expect(await addOpponentRosterPlayers(db, ACTOR, input)).toEqual({ ok: false, code: 'failed', error: 'Something went wrong. Please try again.' });
    const line = (console.error as jest.Mock).mock.calls[0][0] as string;
    expect(line).toContain(`team=${OPP}`);
    expect(line).toContain(`actor=${ACTOR}`);
  });
});

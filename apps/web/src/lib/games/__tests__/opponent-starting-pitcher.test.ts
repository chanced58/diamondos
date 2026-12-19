import { fakeDb } from '@/lib/services/__tests__/fake-db';
import {
  NEW_OPPONENT_PITCHER,
  OPPONENT_PITCHER_REQUIRED,
  applyOpponentStartingPitcher,
  loadOpponentPitcherOptions,
  opponentPitcherChoiceFromFormData,
} from '../opponent-starting-pitcher';

const game = { gameId: 'g1', opponentTeamId: 'opp-team', leagueGameId: null as string | null };

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

describe('opponentPitcherChoiceFromFormData', () => {
  it('should be null when the form named no pitcher', () => {
    expect(opponentPitcherChoiceFromFormData(form({ gameId: 'g1' }))).toBeNull();
  });

  it('should read a roster pick', () => {
    expect(opponentPitcherChoiceFromFormData(form({ opponentPitcherId: 'p1' }))).toEqual({
      kind: 'roster',
      opponentPlayerId: 'p1',
    });
  });

  it('should read a new pitcher, trimmed', () => {
    expect(
      opponentPitcherChoiceFromFormData(
        form({
          opponentPitcherId: NEW_OPPONENT_PITCHER,
          opponentPitcherFirstName: ' Sam ',
          opponentPitcherLastName: 'Lee',
          opponentPitcherJersey: '12 ',
        }),
      ),
    ).toEqual({ kind: 'new', firstName: 'Sam', lastName: 'Lee', jerseyNumber: '12' });
  });
});

describe('loadOpponentPitcherOptions', () => {
  it('should offer nothing when the game has no opponent team yet', async () => {
    const { db, calls } = fakeDb();
    expect(await loadOpponentPitcherOptions(db, { ...game, opponentTeamId: null })).toEqual({
      options: [],
      selectedId: null,
    });
    expect(calls).toHaveLength(0);
  });

  it("should name their pickable players and preselect their lineup's P", async () => {
    const { db } = fakeDb({
      'opponent_players.select': {
        data: [
          { id: 'p1', first_name: 'Sam', last_name: 'Lee', jersey_number: '12', placeholder_game_id: null, is_fill_in: false },
          { id: 'p2', first_name: '', last_name: '', jersey_number: '7', placeholder_game_id: null, is_fill_in: false },
          { id: 'p3', first_name: 'Other', last_name: 'Game', jersey_number: null, placeholder_game_id: 'lg-other', is_fill_in: false },
          { id: 'p4', first_name: 'Fill', last_name: 'In', jersey_number: null, placeholder_game_id: null, is_fill_in: true },
        ],
      },
      'opponent_game_lineups.select': { data: [{ opponent_player_id: 'p2' }] },
    });
    expect(await loadOpponentPitcherOptions(db, game)).toEqual({
      options: [
        { id: 'p1', name: '#12 Sam Lee' },
        { id: 'p2', name: '#7' },
      ],
      selectedId: 'p2',
    });
  });
});

describe('applyOpponentStartingPitcher', () => {
  it('should refuse a start with no choice and no P in their lineup', async () => {
    const { db } = fakeDb({
      'opponent_game_lineups.select': { data: [{ id: 'l1', opponent_player_id: 'p1', starting_position: null }] },
    });
    expect(await applyOpponentStartingPitcher(db, game, null)).toEqual({ ok: false, error: OPPONENT_PITCHER_REQUIRED });
  });

  it("should not accept a lineup P who is no longer on their roster", async () => {
    const { db } = fakeDb({
      'opponent_game_lineups.select': { data: [{ id: 'l1', opponent_player_id: 'p1', starting_position: 'pitcher' }] },
      'opponent_players.select': { data: null },
    });
    expect(await applyOpponentStartingPitcher(db, game, null)).toEqual({ ok: false, error: OPPONENT_PITCHER_REQUIRED });
  });

  it("should accept their lineup's P when the form named none", async () => {
    const { db, calls } = fakeDb({
      'opponent_game_lineups.select': { data: [{ id: 'l1', opponent_player_id: 'p1', starting_position: 'pitcher' }] },
      'opponent_players.select': { data: { id: 'p1', placeholder_game_id: null, is_fill_in: false } },
    });
    expect(await applyOpponentStartingPitcher(db, game, null)).toEqual({ ok: true, opponentPlayerId: 'p1' });
    expect(calls.filter((c) => c.op !== 'select')).toHaveLength(0);
  });

  it('should refuse a start with no opponent team', async () => {
    const { db } = fakeDb();
    const result = await applyOpponentStartingPitcher(db, { ...game, opponentTeamId: null }, null);
    expect(result.ok).toBe(false);
  });

  it('should make a roster pick their P, clearing it from anyone else', async () => {
    const { db, calls } = fakeDb({
      'opponent_game_lineups.select': {
        data: [
          { id: 'l1', opponent_player_id: 'p1', starting_position: 'pitcher' },
          { id: 'l2', opponent_player_id: 'p2', starting_position: 'catcher' },
        ],
      },
      'opponent_players.select': { data: { id: 'p2', placeholder_game_id: null, is_fill_in: false } },
    });
    expect(await applyOpponentStartingPitcher(db, game, { kind: 'roster', opponentPlayerId: 'p2' })).toEqual({
      ok: true,
      opponentPlayerId: 'p2',
    });
    const updates = calls.filter((c) => c.table === 'opponent_game_lineups' && c.op === 'update');
    // The new P first, so a failed write never leaves them without one.
    expect(updates).toEqual([
      expect.objectContaining({ payload: { starting_position: 'pitcher' }, filters: { id: 'l2' } }),
      expect.objectContaining({ payload: { starting_position: null }, filters: { id: ['l1'] } }),
    ]);
  });

  it('should give a pitcher who does not bat a lineup row with no slot', async () => {
    const { db, calls } = fakeDb({
      'opponent_game_lineups.select': { data: [] },
      'opponent_players.select': { data: { id: 'p9', placeholder_game_id: null, is_fill_in: false } },
    });
    await applyOpponentStartingPitcher(db, game, { kind: 'roster', opponentPlayerId: 'p9' });
    const insert = calls.find((c) => c.table === 'opponent_game_lineups' && c.op === 'insert');
    expect(insert?.payload).toEqual({
      game_id: 'g1',
      opponent_player_id: 'p9',
      batting_order: null,
      is_starter: true,
      starting_position: 'pitcher',
    });
  });

  it("should refuse a player who isn't on their team", async () => {
    const { db, calls } = fakeDb({
      'opponent_game_lineups.select': { data: [] },
      'opponent_players.select': { data: null },
    });
    const result = await applyOpponentStartingPitcher(db, game, { kind: 'roster', opponentPlayerId: 'elsewhere' });
    expect(result.ok).toBe(false);
    const read = calls.find((c) => c.table === 'opponent_players');
    expect(read?.filters).toMatchObject({ id: 'elsewhere', opponent_team_id: 'opp-team', is_active: true });
    expect(calls.filter((c) => c.op !== 'select')).toHaveLength(0);
  });

  it("should refuse another league game's unknown player", async () => {
    const { db } = fakeDb({
      'opponent_game_lineups.select': { data: [] },
      'opponent_players.select': { data: { id: 'ph', placeholder_game_id: 'lg-other', is_fill_in: false } },
    });
    const result = await applyOpponentStartingPitcher(db, { ...game, leagueGameId: 'lg-1' }, {
      kind: 'roster',
      opponentPlayerId: 'ph',
    });
    expect(result.ok).toBe(false);
  });

  it('should add a new pitcher to their team and mark them P', async () => {
    const { db, calls } = fakeDb({
      'opponent_game_lineups.select': { data: [] },
      'opponent_teams.select': { data: { league_id: null, linked_team_id: null } },
      'opponent_players.select': { data: [] },
      'opponent_players.insert': { data: { id: 'new-p' } },
    });
    expect(
      await applyOpponentStartingPitcher(db, game, { kind: 'new', firstName: 'Sam', lastName: 'Lee', jerseyNumber: '' }),
    ).toEqual({ ok: true, opponentPlayerId: 'new-p' });
    const insert = calls.find((c) => c.table === 'opponent_players' && c.op === 'insert');
    expect(insert?.payload).toEqual({
      opponent_team_id: 'opp-team',
      first_name: 'Sam',
      last_name: 'Lee',
      jersey_number: null,
      primary_position: 'pitcher',
    });
  });

  it('should refuse a blank new pitcher outside a league game', async () => {
    const { db, calls } = fakeDb({ 'opponent_game_lineups.select': { data: [] } });
    const result = await applyOpponentStartingPitcher(db, game, { kind: 'new', firstName: '', lastName: '', jerseyNumber: '' });
    expect(result).toEqual({ ok: false, error: "Enter their pitcher's name or jersey number." });
    expect(calls.filter((c) => c.op !== 'select')).toHaveLength(0);
  });

  it('should add an unnamed pitcher on a league game as an unknown player of it', async () => {
    const { db, calls } = fakeDb({
      'opponent_game_lineups.select': { data: [] },
      'opponent_players.insert': { data: { id: 'unknown-p' } },
    });
    const result = await applyOpponentStartingPitcher(db, { ...game, leagueGameId: 'lg-1' }, {
      kind: 'new',
      firstName: '',
      lastName: '',
      jerseyNumber: '',
    });
    expect(result).toEqual({ ok: true, opponentPlayerId: 'unknown-p' });
    const insert = calls.find((c) => c.table === 'opponent_players' && c.op === 'insert');
    expect(insert?.payload).toMatchObject({ placeholder_game_id: 'lg-1' });
  });

  it('should not add players to a league roster record outside a league game', async () => {
    const { db, calls } = fakeDb({
      'opponent_game_lineups.select': { data: [] },
      'opponent_teams.select': { data: { league_id: 'league-1', linked_team_id: 'team-2' } },
    });
    const result = await applyOpponentStartingPitcher(db, game, { kind: 'new', firstName: 'Sam', lastName: 'Lee', jerseyNumber: '' });
    expect(result.ok).toBe(false);
    expect(calls.filter((c) => c.op !== 'select')).toHaveLength(0);
  });

  it('should reuse the pitcher a refused start already added instead of adding them twice', async () => {
    const { db, calls } = fakeDb({
      'opponent_game_lineups.select': { data: [] },
      'opponent_teams.select': { data: { league_id: null, linked_team_id: null } },
      'opponent_players.select': {
        data: [
          { id: 'other-12', first_name: 'Sam', last_name: 'Lee', jersey_number: '99', placeholder_game_id: null, is_fill_in: false },
          { id: 'added-before', first_name: 'Sam', last_name: 'Lee', jersey_number: '12', placeholder_game_id: null, is_fill_in: false },
        ],
      },
    });
    expect(
      await applyOpponentStartingPitcher(db, game, { kind: 'new', firstName: 'Sam', lastName: 'Lee', jerseyNumber: '12' }),
    ).toEqual({ ok: true, opponentPlayerId: 'added-before' });
    expect(calls.some((c) => c.table === 'opponent_players' && c.op === 'insert')).toBe(false);
  });
});

import { dropRowsBeingDeleted } from '../pull-changes-filter';

describe('dropRowsBeingDeleted', () => {
  it('should drop an updated row that the same pull deletes', () => {
    const result = dropRowsBeingDeleted({
      opponent_game_lineups: {
        created: [],
        updated: [{ id: 'slot', game_remote_id: 'other' }, { id: 'kept', game_remote_id: 'other' }],
        deleted: ['slot'],
      },
    }, new Set());
    expect(result.opponent_game_lineups.updated.map((row) => row.id)).toEqual(['kept']);
    expect(result.opponent_game_lineups.deleted).toEqual(['slot']);
  });

  it('should drop every pulled row under a game being removed', () => {
    const result = dropRowsBeingDeleted({
      game_events: { created: [], updated: [{ id: 'e1', game_remote_id: 'gone' }, { id: 'e2', game_remote_id: 'live' }], deleted: [] },
      game_lineups: { created: [], updated: [{ id: 'l1', game_remote_id: 'gone' }], deleted: [] },
      opponent_game_lineups: { created: [], updated: [{ id: 'o1', game_remote_id: 'gone' }], deleted: [] },
    }, new Set(['gone']));
    expect(result.game_events.updated.map((row) => row.id)).toEqual(['e2']);
    expect(result.game_lineups.updated).toEqual([]);
    expect(result.opponent_game_lineups.updated).toEqual([]);
  });

  it('should drop a game pulled as updated that the same pull deletes', () => {
    const result = dropRowsBeingDeleted({
      games: { created: [], updated: [{ id: 'gone' }, { id: 'live' }], deleted: ['gone'] },
    }, new Set(['gone']));
    expect(result.games.updated.map((row) => row.id)).toEqual(['live']);
  });

  it('should leave tables that do not belong to a game alone', () => {
    const players = { created: [], updated: [{ id: 'p1', game_remote_id: 'gone' }], deleted: [] };
    const result = dropRowsBeingDeleted({ players }, new Set(['gone']));
    expect(result.players.updated).toEqual(players.updated);
  });
});

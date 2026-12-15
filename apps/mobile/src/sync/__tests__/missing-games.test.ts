import {
  DELETED_GAME_LOOKUP_CHUNK,
  findDeletedGames,
  findGamesMissingOnServer,
  MISSING_GAME_LOOKUP_CHUNK,
} from '../missing-games';

const visible = (ids: string[]) => async (requested: string[]) => ({
  data: requested.filter((id) => ids.includes(id)).map((id) => ({ id })),
  error: null,
});

describe('findGamesMissingOnServer', () => {
  it('should return the games the server no longer shows', async () => {
    const missing = await findGamesMissingOnServer(['live', 'deleted'], visible(['live']));
    expect([...missing]).toEqual(['deleted']);
  });

  it('should return nothing when every game is still there', async () => {
    const missing = await findGamesMissingOnServer(['a', 'b'], visible(['a', 'b']));
    expect(missing.size).toBe(0);
  });

  it('should not ask the server when there are no games', async () => {
    const fetchVisible = jest.fn(visible([]));
    const missing = await findGamesMissingOnServer([], fetchVisible);
    expect(missing.size).toBe(0);
    expect(fetchVisible).not.toHaveBeenCalled();
  });

  it('should treat a failed lookup as nothing missing rather than every game missing', async () => {
    const fetchVisible = async () => ({ data: null, error: { message: 'network down' } });
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const missing = await findGamesMissingOnServer(['a', 'b'], fetchVisible);
    expect(missing.size).toBe(0);
    warn.mockRestore();
  });

  it('should treat a thrown lookup as nothing missing', async () => {
    const fetchVisible = async () => {
      throw new Error('fetch failed');
    };
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const missing = await findGamesMissingOnServer(['a'], fetchVisible);
    expect(missing.size).toBe(0);
    warn.mockRestore();
  });

  it('should look games up in chunks and ask about each game once', async () => {
    const ids = Array.from({ length: MISSING_GAME_LOOKUP_CHUNK + 5 }, (_, index) => `g${index}`);
    const fetchVisible = jest.fn(visible(ids.slice(1)));
    const missing = await findGamesMissingOnServer([...ids, 'g0'], fetchVisible);
    expect(fetchVisible).toHaveBeenCalledTimes(2);
    expect(fetchVisible.mock.calls[0][0]).toHaveLength(MISSING_GAME_LOOKUP_CHUNK);
    expect(fetchVisible.mock.calls[1][0]).toHaveLength(5);
    expect([...missing]).toEqual(['g0']);
  });

  it('should decide nothing when any chunk fails', async () => {
    const ids = Array.from({ length: MISSING_GAME_LOOKUP_CHUNK + 1 }, (_, index) => `g${index}`);
    let call = 0;
    const fetchVisible = async (requested: string[]) => {
      call += 1;
      if (call === 2) return { data: null, error: { message: 'timeout' } };
      return { data: requested.slice(1).map((id) => ({ id })), error: null };
    };
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const missing = await findGamesMissingOnServer(ids, fetchVisible);
    expect(missing.size).toBe(0);
    warn.mockRestore();
  });
});

describe('findDeletedGames', () => {
  const server = (gone: string[]) => async (ids: string[]) => ({ data: ids.filter((id) => gone.includes(id)), error: null });

  it('should return the games the server has no row for', async () => {
    expect([...((await findDeletedGames(['a', 'b'], server(['b']))) ?? [])]).toEqual(['b']);
  });

  it('should not ask the server when there are no games', async () => {
    const fetchDeleted = jest.fn(server([]));
    expect((await findDeletedGames([], fetchDeleted))?.size).toBe(0);
    expect(fetchDeleted).not.toHaveBeenCalled();
  });

  it('should confirm nothing when a lookup fails', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await findDeletedGames(['a'], async () => ({ data: null, error: { message: 'boom' } }))).toBeNull();
    expect(await findDeletedGames(['a'], async () => { throw new Error('offline'); })).toBeNull();
    warn.mockRestore();
  });

  it('should ask in chunks and confirm nothing if a later chunk fails', async () => {
    const ids = Array.from({ length: DELETED_GAME_LOOKUP_CHUNK + 1 }, (_, i) => `g${i}`);
    const fetchDeleted = jest.fn(async (requested: string[]) =>
      requested.length === 1 ? { data: null, error: { message: 'timeout' } } : { data: requested, error: null });
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await findDeletedGames(ids, fetchDeleted)).toBeNull();
    expect(fetchDeleted).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });
});

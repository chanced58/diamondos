import { IN_CHUNK_SIZE, inChunks } from '../chunked-in';

const ids = (count: number) => Array.from({ length: count }, (_, index) => `id-${index}`);

describe('inChunks', () => {
  it('should fetch nothing for no ids', async () => {
    const fetchChunk = jest.fn();
    expect(await inChunks([], IN_CHUNK_SIZE, fetchChunk)).toEqual([]);
    expect(fetchChunk).not.toHaveBeenCalled();
  });

  it('should fetch at most size ids per call and merge the rows in chunk order', async () => {
    const fetchChunk = jest.fn(async (chunk: string[]) => chunk.map((id) => ({ id })));
    const rows = await inChunks(ids(450), 200, fetchChunk);
    expect(fetchChunk.mock.calls.map(([chunk]) => chunk.length)).toEqual([200, 200, 50]);
    expect(rows.map((row) => row.id)).toEqual(ids(450));
  });

  it('should reject when a chunk fails', async () => {
    const boom = new Error('boom');
    const fetchChunk = jest.fn(async (chunk: string[]) => {
      if (chunk[0] === 'id-200') throw boom;
      return chunk;
    });
    await expect(inChunks(ids(250), 200, fetchChunk)).rejects.toBe(boom);
  });

  it('should refuse a chunk size below one', async () => {
    await expect(inChunks(ids(3), 0, jest.fn())).rejects.toThrow(RangeError);
  });
});

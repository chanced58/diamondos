/**
 * PostgREST sends an `.in()` filter in the request URL, so a long id list (a
 * published 200-game season, say) makes the request too long. Reads by id
 * lists that grow with a league's games go through `inChunks`.
 */

/** Ids per `.in()` request. */
export const IN_CHUNK_SIZE = 200;

/**
 * Calls `fetchChunk` once per `size` ids (in parallel) and concatenates the
 * rows in chunk order. No ids, no calls. Rejects with the first chunk's error;
 * `fetchChunk` throws on a query error.
 */
export async function inChunks<T>(
  ids: readonly string[],
  size: number,
  fetchChunk: (chunk: string[]) => PromiseLike<T[]>,
): Promise<T[]> {
  if (!Number.isInteger(size) || size < 1) {
    throw new RangeError(`inChunks size must be a positive integer, got ${size}`);
  }
  const chunks: string[][] = [];
  for (let index = 0; index < ids.length; index += size) {
    chunks.push(ids.slice(index, index + size));
  }
  const results = await Promise.all(chunks.map((chunk) => fetchChunk(chunk)));
  return ([] as T[]).concat(...results);
}

import type { SupabaseClient } from '@supabase/supabase-js';
import { expireImportUploads, IMPORT_UPLOAD_RETENTION_DAYS } from '../expire-uploads';

function fakeDb(options: {
  rows?: { path: string }[];
  rpcError?: { message: string };
  failChunk?: (paths: string[]) => boolean;
  /** Paths Storage no longer has, so it deletes nothing for them. */
  missing?: string[];
}) {
  const rpc = jest.fn().mockResolvedValue({ data: options.rows ?? [], error: options.rpcError ?? null });
  const remove = jest.fn(async (paths: string[]) =>
    options.failChunk?.(paths)
      ? { data: null, error: { message: 'storage down' } }
      : { data: paths.filter((p) => !options.missing?.includes(p)).map((name) => ({ name })), error: null },
  );
  const from = jest.fn(() => ({ remove }));
  const db = { rpc, storage: { from } } as unknown as SupabaseClient;
  return { db, rpc, remove, from };
}

beforeEach(() => {
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('expireImportUploads', () => {
  it('should ask the database for uploads past the retention period', async () => {
    const { db, rpc } = fakeDb({});

    await expireImportUploads(db);

    expect(rpc).toHaveBeenCalledWith('expire_import_uploads', {
      p_older_than_days: IMPORT_UPLOAD_RETENTION_DAYS,
      p_limit: 1000,
    });
  });

  it('should remove the named files from the imports bucket', async () => {
    const { db, remove, from } = fakeDb({ rows: [{ path: 'l/b/0-batting.csv' }, { path: 'l/b/1-pitching.csv' }] });

    const result = await expireImportUploads(db);

    expect(from).toHaveBeenCalledWith('imports');
    expect(remove).toHaveBeenCalledWith(['l/b/0-batting.csv', 'l/b/1-pitching.csv']);
    expect(result).toEqual({ removed: 2, failed: 0 });
  });

  it('should count only the files Storage deleted, and treat ones already gone as done', async () => {
    const { db } = fakeDb({
      rows: [{ path: 'l/b/0-batting.csv' }, { path: 'l/b/1-pitching.csv' }],
      missing: ['l/b/1-pitching.csv'],
    });

    expect(await expireImportUploads(db)).toEqual({ removed: 1, failed: 0 });
  });

  it('should not call storage when nothing has expired', async () => {
    const { db, remove } = fakeDb({ rows: [] });

    expect(await expireImportUploads(db)).toEqual({ removed: 0, failed: 0 });
    expect(remove).not.toHaveBeenCalled();
  });

  it('should remove files in chunks of 100 and keep going after a chunk fails', async () => {
    const rows = Array.from({ length: 250 }, (_, i) => ({ path: `l/b/${i}.csv` }));
    const { db, remove } = fakeDb({ rows, failChunk: (paths) => paths[0] === 'l/b/100.csv' });

    const result = await expireImportUploads(db);

    expect(remove.mock.calls.map(([paths]) => paths.length)).toEqual([100, 100, 50]);
    expect(result).toEqual({ removed: 150, failed: 100 });
  });

  it('should throw when the database call fails', async () => {
    const { db, remove } = fakeDb({ rpcError: { message: 'permission denied' } });

    await expect(expireImportUploads(db)).rejects.toThrow('expire_import_uploads failed: permission denied');
    expect(remove).not.toHaveBeenCalled();
  });
});

import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * An in-memory stand-in for the service-role client, covering the calls the
 * announcement and sponsor ad services make: filtered reads, insert, update,
 * delete and storage remove.
 */

export type Row = Record<string, unknown>;

export interface FakeDb {
  db: SupabaseClient;
  tables: Record<string, Row[]>;
  removed: string[][];
  rpcCalls: Array<[string, Record<string, unknown>]>;
}

export function promotionFakeDb(
  tables: Record<string, Row[]>,
  options: { failTable?: string; failRemove?: boolean; rpcResult?: { data: unknown; error: { message: string; hint?: string } | null } } = {},
): FakeDb {
  const removed: string[][] = [];
  const rpcCalls: Array<[string, Record<string, unknown>]> = [];
  let nextId = 1;

  function query(table: string) {
    const filters: Array<[string, unknown]> = [];
    let mode: 'select' | 'insert' | 'update' | 'delete' = 'select';
    let payload: Row | null = null;
    const rows = () => (tables[table] ??= []);
    const matches = (row: Row) => filters.every(([key, value]) => row[key] === value);
    const fail = () => table === options.failTable;

    function run(): { data: Row[] | null; error: { message: string } | null } {
      if (fail()) return { data: null, error: { message: `${table} failed` } };
      if (mode === 'insert') {
        const row = { id: `new-${nextId++}`, ...payload };
        rows().push(row);
        return { data: [row], error: null };
      }
      const hit = rows().filter(matches);
      if (mode === 'update') hit.forEach((row) => Object.assign(row, payload));
      if (mode === 'delete') tables[table] = rows().filter((row) => !matches(row));
      // Copies, as a real read returns: a later update must not change rows already read.
      const ordered = hit.map((row) => ({ ...row })).sort((a, b) => Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0));
      return { data: ordered, error: null };
    }

    const builder: Record<string, unknown> = {
      select: () => builder,
      insert: (row: Row) => { mode = 'insert'; payload = row; return builder; },
      update: (patch: Row) => { mode = 'update'; payload = patch; return builder; },
      delete: () => { mode = 'delete'; return builder; },
      eq: (key: string, value: unknown) => { filters.push([key, value]); return builder; },
      order: () => builder,
      single: () => {
        const result = run();
        return Promise.resolve({ data: result.data?.[0] ?? null, error: result.error });
      },
      maybeSingle: () => {
        const result = run();
        return Promise.resolve({ data: result.data?.[0] ?? null, error: result.error });
      },
      then: (resolve: (value: unknown) => unknown) => Promise.resolve(run()).then(resolve),
    };
    return builder;
  }

  const db = {
    from: (table: string) => query(table),
    rpc: (name: string, args: Record<string, unknown>) => {
      rpcCalls.push([name, args]);
      return Promise.resolve(options.rpcResult ?? { data: true, error: null });
    },
    storage: {
      from: (bucket: string) => ({
        remove: (paths: string[]) => {
          removed.push(paths);
          return Promise.resolve(options.failRemove ? { data: null, error: { message: 'remove failed' } } : { data: [], error: null });
        },
        getPublicUrl: (path: string) => ({ data: { publicUrl: `https://cdn.test/${bucket}/${path}` } }),
      }),
    },
  };
  return { db: db as unknown as SupabaseClient, tables, removed, rpcCalls };
}

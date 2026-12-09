import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * An in-memory stand-in for the service-role client, covering the calls the
 * league award services make: filtered and paged reads, insert, update,
 * delete and rpc. Rows are copied on the way in and out, as a real client.
 */

export type Row = Record<string, unknown>;
export type FakeError = { code?: string; message: string; details?: string; hint?: string };
type Result = { data: unknown; error: FakeError | null };

export interface AwardFakeDb {
  db: SupabaseClient;
  tables: Record<string, Row[]>;
  rpcCalls: Array<[string, Record<string, unknown>]>;
}

export function awardFakeDb(
  tables: Record<string, Row[]>,
  options: {
    /** Fail `<table>:<select|insert|update|delete>` with this error. */
    errors?: Record<string, FakeError>;
    rpc?: (name: string, args: Record<string, unknown>) => Result;
  } = {},
): AwardFakeDb {
  const rpcCalls: Array<[string, Record<string, unknown>]> = [];
  let nextId = 1;

  function query(table: string) {
    const filters: Array<(row: Row) => boolean> = [];
    let mode: 'select' | 'insert' | 'update' | 'delete' = 'select';
    let payload: Row | Row[] | null = null;
    let range: [number, number] | null = null;
    const rows = () => (tables[table] ??= []);

    function run(): Result {
      const failure = options.errors?.[`${table}:${mode}`];
      if (failure) return { data: null, error: failure };
      if (mode === 'insert') {
        const inserted = (Array.isArray(payload) ? payload : [payload ?? {}]).map((row) => ({
          id: `new-${nextId++}`,
          created_at: new Date(2027, 0, nextId).toISOString(),
          updated_at: `v-new-${nextId}`,
          ...row,
        }));
        rows().push(...inserted);
        return { data: inserted.map((row) => ({ ...row })), error: null };
      }
      const hit = rows().filter((row) => filters.every((f) => f(row)));
      if (mode === 'update') hit.forEach((row) => Object.assign(row, payload, { updated_at: `v-upd-${nextId++}` }));
      if (mode === 'delete') tables[table] = rows().filter((row) => !hit.includes(row));
      const copies = hit.map((row) => ({ ...row }));
      return { data: range ? copies.slice(range[0], range[1] + 1) : copies, error: null };
    }

    const builder: Record<string, unknown> = {
      select: () => builder,
      insert: (row: Row | Row[]) => {
        mode = 'insert';
        payload = row;
        return builder;
      },
      update: (patch: Row) => {
        mode = 'update';
        payload = patch;
        return builder;
      },
      delete: () => {
        mode = 'delete';
        return builder;
      },
      eq: (key: string, value: unknown) => {
        filters.push((row) => row[key] === value);
        return builder;
      },
      in: (key: string, values: unknown[]) => {
        filters.push((row) => values.includes(row[key]));
        return builder;
      },
      is: (key: string, value: unknown) => {
        filters.push((row) => (row[key] ?? null) === value);
        return builder;
      },
      not: (key: string, op: string, value: unknown) => {
        if (op === 'is') filters.push((row) => (row[key] ?? null) !== value);
        return builder;
      },
      order: () => builder,
      limit: () => builder,
      range: (from: number, to: number) => {
        range = [from, to];
        return builder;
      },
      single: () => {
        const result = run();
        const data = Array.isArray(result.data) ? (result.data[0] ?? null) : result.data;
        return Promise.resolve({ data, error: result.error });
      },
      maybeSingle: () => {
        const result = run();
        const data = Array.isArray(result.data) ? (result.data[0] ?? null) : result.data;
        return Promise.resolve({ data, error: result.error });
      },
      then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
        Promise.resolve(run()).then(resolve, reject),
    };
    return builder;
  }

  const db = {
    from: (table: string) => query(table),
    rpc: (name: string, args: Record<string, unknown>) => {
      rpcCalls.push([name, args]);
      return Promise.resolve(options.rpc?.(name, args) ?? { data: [], error: null });
    },
  };
  return { db: db as unknown as SupabaseClient, tables, rpcCalls };
}

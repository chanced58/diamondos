import type { SupabaseClient } from '@supabase/supabase-js';

type Row = Record<string, unknown>;

export interface FakeDb {
  db: SupabaseClient;
  /** Every read's `in` filters, by table. */
  reads: Array<{ table: string; inFilters: Array<[string, unknown[]]> }>;
  deletes: Array<{ table: string; filters: Array<[string, unknown]> }>;
  inserts: Array<{ table: string; rows: Row[] }>;
}

/** PostgREST's response cap: a read without `.range` returns at most this many rows. */
const ROW_CAP = 1000;

/**
 * A Supabase stand-in over in-memory tables: reads apply `eq`, `in` and
 * `range` (and the server's 1000-row cap); deletes and inserts are recorded,
 * not applied. `rpc` answers from `rpcs`.
 */
export function fakeDb(
  tables: Record<string, Row[]>,
  rpcs: Record<string, Row[]> = {},
  /** Runs after each insert, e.g. to change a table mid-rebuild. */
  onInsert?: (table: string) => void,
): FakeDb {
  const reads: FakeDb['reads'] = [];
  const deletes: FakeDb['deletes'] = [];
  const inserts: FakeDb['inserts'] = [];
  const from = (table: string) => {
    let rows = [...(tables[table] ?? [])];
    let range: [number, number] | null = null;
    let max = ROW_CAP;
    let deleting: { table: string; filters: Array<[string, unknown]> } | null = null;
    const read = { table, inFilters: [] as Array<[string, unknown[]]> };
    reads.push(read);
    const result = () => ({ data: range ? rows.slice(range[0], range[1] + 1) : rows.slice(0, max), error: null });
    const chain = {
      select: () => chain,
      order: () => chain,
      eq: (column: string, value: unknown) => {
        if (deleting) deleting.filters.push([column, value]);
        else rows = rows.filter((row) => row[column] === value);
        return chain;
      },
      in: (column: string, values: unknown[]) => {
        read.inFilters.push([column, values]);
        rows = rows.filter((row) => values.includes(row[column]));
        return chain;
      },
      limit: (n: number) => {
        max = n;
        return chain;
      },
      range: (start: number, end: number) => {
        range = [start, end];
        return chain;
      },
      maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
      delete: () => {
        deleting = { table, filters: [] };
        deletes.push(deleting);
        return chain;
      },
      insert: async (inserted: Row[]) => {
        inserts.push({ table, rows: inserted });
        onInsert?.(table);
        return { error: null };
      },
      then: (resolve: (value: unknown) => void) => resolve(deleting ? { error: null } : result()),
    };
    return chain;
  };
  const rpc = async (fn: string) => ({ data: rpcs[fn] ?? [], error: null });
  return { db: { from, rpc } as unknown as SupabaseClient, reads, deletes, inserts };
}

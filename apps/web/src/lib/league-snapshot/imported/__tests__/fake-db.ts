import type { SupabaseClient } from '@supabase/supabase-js';

type Row = Record<string, unknown>;

export interface FakeDb {
  db: SupabaseClient;
  deletes: Array<{ table: string; filters: Array<[string, unknown]> }>;
  inserts: Array<{ table: string; rows: Row[] }>;
}

/**
 * A Supabase stand-in over in-memory tables: reads apply `eq`, `in` and
 * `range`; deletes and inserts are recorded, not applied.
 */
export function fakeDb(tables: Record<string, Row[]>): FakeDb {
  const deletes: FakeDb['deletes'] = [];
  const inserts: FakeDb['inserts'] = [];
  const from = (table: string) => {
    let rows = [...(tables[table] ?? [])];
    let range: [number, number] | null = null;
    let deleting: { table: string; filters: Array<[string, unknown]> } | null = null;
    const result = () => ({ data: range ? rows.slice(range[0], range[1] + 1) : rows, error: null });
    const chain = {
      select: () => chain,
      order: () => chain,
      eq: (column: string, value: unknown) => {
        if (deleting) deleting.filters.push([column, value]);
        else rows = rows.filter((row) => row[column] === value);
        return chain;
      },
      in: (column: string, values: unknown[]) => {
        rows = rows.filter((row) => values.includes(row[column]));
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
        return { error: null };
      },
      then: (resolve: (value: unknown) => void) => resolve(deleting ? { error: null } : result()),
    };
    return chain;
  };
  return { db: { from } as unknown as SupabaseClient, deletes, inserts };
}

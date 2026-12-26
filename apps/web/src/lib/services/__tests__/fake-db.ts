import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * A chainable Supabase client fake for service tests. Results are keyed
 * `table.op` (op = select | insert | update | upsert | delete); an array is consumed in
 * call order, its last entry repeating, and a function picks the result from
 * the call (its filters, say) when one table is read several ways. Array `data`
 * is cut to the `.range(from, to)` a read asked for (and to `rowCap` rows, like a server
 * whose row cap is below the page size), so a paged read ends on an empty page. Every call is recorded with its filters and payload so tests can assert scoping.
 */

export type FakeOp = 'select' | 'insert' | 'update' | 'upsert' | 'delete';
export interface FakeCall {
  table: string;
  op: FakeOp;
  filters: Record<string, unknown>;
  payload?: unknown;
  /** The `.range(from, to)` a paged read asked for, when it asked for one. */
  range?: [number, number];
  /** The columns of the `.order()` calls, in call order, when there were any. */
  orders?: string[];
}
export type FakeResult = { data?: unknown; error?: unknown; count?: number };
export type FakeResultFor = (call: FakeCall) => FakeResult;

export function fakeDb(
  results: Record<string, FakeResult | FakeResult[] | FakeResultFor> = {},
  options: { rowCap?: number } = {},
) {
  const calls: FakeCall[] = [];
  const consumed: Record<string, number> = {};

  function next(key: string, call: FakeCall): FakeResult {
    const entry = results[key];
    if (typeof entry === 'function') return pageOf(entry(call), call);
    if (!Array.isArray(entry)) return pageOf(entry ?? {}, call);
    const index = consumed[key] ?? 0;
    consumed[key] = index + 1;
    return pageOf(entry[Math.min(index, entry.length - 1)] ?? {}, call);
  }

  function pageOf(result: FakeResult, call: FakeCall): FakeResult {
    if (!call.range || !Array.isArray(result.data)) return result;
    const [from, to] = call.range;
    const end = Math.min(to + 1, from + (options.rowCap ?? Infinity));
    return { ...result, data: result.data.slice(from, end) };
  }

  const db = {
    // A function call answers from `rpc.<name>`; its arguments record as the call's payload.
    rpc(name: string, args?: unknown) {
      const call: FakeCall = { table: `rpc.${name}`, op: 'select', filters: {}, payload: args };
      calls.push(call);
      // The answer is read after the caller's synchronous `.range(from, to)`, so a paged rpc read is cut like a table's.
      const answer = Promise.resolve().then(() => ({ data: null, error: null, ...next(`rpc.${name}`, call) }));
      return Object.assign(answer, {
        range: (from: number, to: number) => {
          call.range = [from, to];
          return answer;
        },
      });
    },
    from(table: string) {
      const call: FakeCall = { table, op: 'select', filters: {} };
      calls.push(call);
      let settled: Promise<FakeResult> | null = null;
      const resolve = () => {
        settled ??= Promise.resolve({ data: null, error: null, ...next(`${table}.${call.op}`, call) });
        return settled;
      };
      const builder: Record<string, unknown> = {
        select: () => builder,
        insert: (payload: unknown) => { call.op = 'insert'; call.payload = payload; return builder; },
        update: (payload: unknown) => { call.op = 'update'; call.payload = payload; return builder; },
        upsert: (payload: unknown) => { call.op = 'upsert'; call.payload = payload; return builder; },
        delete: () => { call.op = 'delete'; return builder; },
        eq: (col: string, val: unknown) => { call.filters[col] = val; return builder; },
        in: (col: string, val: unknown) => { call.filters[col] = val; return builder; },
        // Range filters record as `col>=` / `col<`, so a test can tell them apart.
        gte: (col: string, val: unknown) => { call.filters[`${col}>=`] = val; return builder; },
        lt: (col: string, val: unknown) => { call.filters[`${col}<`] = val; return builder; },
        lte: (col: string, val: unknown) => { call.filters[`${col}<=`] = val; return builder; },
        gt: (col: string, val: unknown) => { call.filters[`${col}>`] = val; return builder; },
        neq: (col: string, val: unknown) => { call.filters[`${col}!=`] = val; return builder; },
        is: (col: string, val: unknown) => { call.filters[`${col} is`] = val; return builder; },
        ilike: (col: string, val: unknown) => { call.filters[`${col} ilike`] = val; return builder; },
        // A PostgREST `or` expression records as-is under `or`, or `<table>.or` on an embedded table.
        or: (expression: string, opts?: { referencedTable?: string }) => {
          call.filters[opts?.referencedTable ? `${opts.referencedTable}.or` : 'or'] = expression;
          return builder;
        },
        not: () => builder,
        order: (col: string) => { (call.orders ??= []).push(col); return builder; },
        limit: () => builder,
        range: (from: number, to: number) => { call.range = [from, to]; return builder; },
        single: resolve,
        maybeSingle: resolve,
        then: (onFulfilled: (v: unknown) => unknown, onRejected?: (e: unknown) => unknown) =>
          resolve().then(onFulfilled, onRejected),
      };
      return builder;
    },
  };
  return { db: db as unknown as SupabaseClient, calls };
}

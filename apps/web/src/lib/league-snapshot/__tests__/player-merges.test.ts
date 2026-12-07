import type { SupabaseClient } from '@supabase/supabase-js';
import {
  combinedOptOut,
  loadActiveMerges,
  finalTarget,
  mergeMapForSeason,
  mergeTargets,
  remapLines,
  type PlayerMergeRow,
} from '../player-merges';

function merge(source: string, target: string, seasons: string[] | null): PlayerMergeRow {
  return { id: `${source}-${target}`, sourcePlayerId: source, targetPlayerId: target, seasons };
}

describe('mergeMapForSeason', () => {
  it('should map a duplicate only in its selected seasons', () => {
    const merges = [merge('A', 'B', ['Spring 2024'])];
    expect(mergeMapForSeason(merges, 'Spring 2024')).toEqual(new Map([['A', 'B']]));
    expect(mergeMapForSeason(merges, 'Spring 2025')).toEqual(new Map());
  });

  it('should treat null seasons as every season', () => {
    expect(mergeMapForSeason([merge('A', 'B', null)], 'Fall 2030')).toEqual(new Map([['A', 'B']]));
  });

  it('should resolve chains to the final kept player', () => {
    const merges = [merge('A', 'B', ['Spring 2024']), merge('B', 'C', null)];
    expect(mergeMapForSeason(merges, 'Spring 2024')).toEqual(new Map([['A', 'C'], ['B', 'C']]));
    expect(mergeMapForSeason(merges, 'Spring 2025')).toEqual(new Map([['B', 'C']]));
  });

  it('should drop a chain that loops instead of hanging', () => {
    const map = mergeMapForSeason([merge('A', 'B', null), merge('B', 'A', null)], 'Spring 2024');
    expect(map.has('A')).toBe(false);
    expect(map.has('B')).toBe(false);
  });
});

describe('finalTarget', () => {
  it('should follow the chain for one season and return the player itself when not combined', () => {
    const merges = [merge('A', 'B', ['Spring 2024']), merge('B', 'C', null)];
    expect(finalTarget(merges, 'A', 'Spring 2024')).toBe('C');
    expect(finalTarget(merges, 'A', 'Spring 2025')).toBe('A');
  });
});

describe('remapLines', () => {
  it('should merge a duplicate line into the kept player without changing the input', () => {
    const input = new Map([['A', 1], ['B', 2], ['X', 5]]);
    const out = remapLines(input, new Map([['A', 'B']]), (a, b) => a + b);
    expect(out).toEqual(new Map([['B', 3], ['X', 5]]));
    expect(input.get('A')).toBe(1);
    expect(out).not.toBe(input);
  });

  it('should move a duplicate line to a kept player with no line of their own', () => {
    expect(remapLines(new Map([['A', 4]]), new Map([['A', 'B']]), (a, b) => a + b)).toEqual(new Map([['B', 4]]));
  });
});

describe('combinedOptOut', () => {
  it('should opt out a kept player when a combined record opted out', () => {
    expect(combinedOptOut(new Map([['A', true], ['B', false]]), new Map([['A', 'B']])).get('B')).toBe(true);
  });

  it('should leave a kept player shown when neither record opted out', () => {
    expect(combinedOptOut(new Map([['A', false]]), new Map([['A', 'B']])).get('B')).toBe(false);
  });
});

describe('mergeTargets', () => {
  it('should list each kept player once', () => {
    expect(mergeTargets(new Map([['A', 'C'], ['B', 'C']]))).toEqual(['C']);
  });
});

describe('loadActiveMerges', () => {
  it('should read every page of a league with more combines than one page holds', async () => {
    const rows = Array.from({ length: 1500 }, (_, i) => ({
      id: `m${i}`,
      source_player_id: `s${i}`,
      target_player_id: `t${i}`,
      seasons: null,
    }));
    const ranges: Array<[number, number]> = [];
    const builder = {
      select: () => builder,
      eq: () => builder,
      is: () => builder,
      order: () => builder,
      range: (from: number, to: number) => {
        ranges.push([from, to]);
        return Promise.resolve({ data: rows.slice(from, Math.min(to + 1, from + 1000)), error: null });
      },
    };
    const db = { from: () => builder } as unknown as SupabaseClient;
    const merges = await loadActiveMerges(db, 'L');
    expect(merges).toHaveLength(1500);
    expect(merges[1499]).toEqual({ id: 'm1499', sourcePlayerId: 's1499', targetPlayerId: 't1499', seasons: null });
  });
});

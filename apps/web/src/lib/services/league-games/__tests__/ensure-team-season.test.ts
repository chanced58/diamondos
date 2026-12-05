import type { SupabaseClient } from '@supabase/supabase-js';
import { ensureTeamSeason } from '../ensure-team-season';

/** A client whose season lookup finds nothing and which records the inserted row. */
function clientRecordingInsert(): { db: SupabaseClient; inserted: Array<Record<string, unknown>> } {
  const inserted: Array<Record<string, unknown>> = [];
  const db = {
    from: () => ({
      select: () => ({
        eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
      }),
      insert: (row: Record<string, unknown>) => {
        inserted.push(row);
        return { select: () => ({ single: async () => ({ data: { id: 'season-1' }, error: null }) }) };
      },
    }),
  } as unknown as SupabaseClient;
  return { db, inserted };
}

describe('ensureTeamSeason', () => {
  it('should give a Winter season its fixed dates across the year', async () => {
    const { db, inserted } = clientRecordingInsert();
    await ensureTeamSeason(db, 'team-1', 'Winter 2026', '2026-12-05');
    expect(inserted[0]).toMatchObject({ name: 'Winter 2026', start_date: '2026-12-01', end_date: '2027-02-28' });
  });

  it('should start any other name on the fallback date with no end', async () => {
    const { db, inserted } = clientRecordingInsert();
    await ensureTeamSeason(db, 'team-1', 'Open League', '2026-12-05');
    expect(inserted[0]).toMatchObject({ start_date: '2026-12-05', end_date: null });
  });
});

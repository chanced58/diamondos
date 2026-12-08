import type { SupabaseClient } from '@supabase/supabase-js';
import { loadLeagueOrganizationLink } from '../organization-link';

const ORG_ID = '22222222-2222-4222-8222-222222222222';

function dbAnswering(result: { data: unknown; error: unknown }) {
  const filters: Record<string, unknown> = {};
  const builder: Record<string, unknown> = {
    select: () => builder,
    eq: (key: string, value: unknown) => {
      filters[key] = value;
      return builder;
    },
    maybeSingle: () => Promise.resolve(result),
  };
  return { db: { from: () => builder } as unknown as SupabaseClient, filters };
}

describe('loadLeagueOrganizationLink', () => {
  it("should give a real organization's name and slug", async () => {
    const { db, filters } = dbAnswering({ data: { name: 'Metro Youth Baseball', slug: 'metro', auto_created: false }, error: null });
    expect(await loadLeagueOrganizationLink(db, ORG_ID)).toEqual({ name: 'Metro Youth Baseball', slug: 'metro' });
    expect(filters).toEqual({ id: ORG_ID });
  });

  it('should give none for an automatic organization', async () => {
    const { db } = dbAnswering({ data: { name: 'Metro', slug: 'metro', auto_created: true }, error: null });
    expect(await loadLeagueOrganizationLink(db, ORG_ID)).toBeNull();
  });

  it('should give none without an organization', async () => {
    const { db } = dbAnswering({ data: null, error: null });
    expect(await loadLeagueOrganizationLink(db, null)).toBeNull();
  });

  it('should give none and log when the read fails', async () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const { db } = dbAnswering({ data: null, error: { message: 'boom' } });
    expect(await loadLeagueOrganizationLink(db, ORG_ID)).toBeNull();
    expect(errorSpy).toHaveBeenCalled();
  });
});

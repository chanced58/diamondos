import type { SupabaseClient } from '@supabase/supabase-js';
import { newSubscriptionRefusal } from '../new-subscription-eligibility';

type Answer = { data: unknown; error: unknown };

/** A query builder whose every filter returns itself and that resolves to the table's answer. */
function fakeDb(answers: Record<string, Answer>): SupabaseClient {
  return {
    from(table: string) {
      const answer = answers[table] ?? { data: null, error: null };
      const builder = {
        select: () => builder,
        eq: () => builder,
        limit: () => Promise.resolve(answer),
        maybeSingle: () => Promise.resolve(answer),
      };
      return builder;
    },
  } as unknown as SupabaseClient;
}

describe('newSubscriptionRefusal', () => {
  it('should refuse a team that has joined a league since the form was opened', async () => {
    const db = fakeDb({ league_members: { data: [{ id: 'membership-1' }], error: null } });
    expect(await newSubscriptionRefusal(db, 'team', 'team-1')).toMatch(/in a league now/);
  });

  it('should allow a team in no league', async () => {
    const db = fakeDb({ league_members: { data: [], error: null } });
    expect(await newSubscriptionRefusal(db, 'team', 'team-1')).toBeNull();
  });

  it('should refuse a league in a real organization', async () => {
    const db = fakeDb({ leagues: { data: { organizations: { auto_created: false } }, error: null } });
    expect(await newSubscriptionRefusal(db, 'league', 'league-1')).toMatch(/part of an organization now/);
  });

  it('should allow a league in its automatic organization', async () => {
    const db = fakeDb({ leagues: { data: { organizations: { auto_created: true } }, error: null } });
    expect(await newSubscriptionRefusal(db, 'league', 'league-1')).toBeNull();
  });

  it('should refuse a league\'s automatic organization', async () => {
    const db = fakeDb({ organizations: { data: { auto_created: true }, error: null } });
    expect(await newSubscriptionRefusal(db, 'organization', 'org-1')).toMatch(/set the plan on the league/);
  });

  it('should allow a real organization', async () => {
    const db = fakeDb({ organizations: { data: { auto_created: false }, error: null } });
    expect(await newSubscriptionRefusal(db, 'organization', 'org-1')).toBeNull();
  });

  it('should throw when the membership read fails', async () => {
    const db = fakeDb({ league_members: { data: null, error: new Error('read failed') } });
    await expect(newSubscriptionRefusal(db, 'team', 'team-1')).rejects.toThrow('read failed');
  });
});

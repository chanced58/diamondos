import type { SupabaseClient } from '@supabase/supabase-js';
import { resolveFeatureRows } from '../entity-features';

/** A catalog grown past the 25 features that 40 entities a call leave room for. */
const CATALOG_SIZE = 30;
jest.mock('@baseball/shared', () => {
  const shared = jest.requireActual('@baseball/shared');
  const grown = Array.from({ length: 30 }, (_, index) => shared.FEATURE_CATALOG[index % shared.FEATURE_CATALOG.length]);
  return { ...shared, FEATURE_CATALOG: grown };
});

it('should resolve fewer entities a call as the catalog grows, so a response stays under the row cap', async () => {
  const ids = Array.from({ length: 80 }, (_, index) => `team-${index}`);
  const rpc = jest.fn().mockResolvedValue({ data: [], error: null });

  await resolveFeatureRows({ rpc } as unknown as SupabaseClient, 'team', ids);

  const sent = rpc.mock.calls.map(([, args]) => args.p_entity_ids as string[]);
  expect(sent.flat()).toEqual(ids);
  for (const chunk of sent) expect(chunk.length * CATALOG_SIZE).toBeLessThanOrEqual(1000);
});

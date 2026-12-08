/**
 * Grace for roster Player Pro ends as the database clock passes it, with no
 * write to invalidate anything, so the public profile must never be served
 * from Next's route or data cache.
 */
import { noStoreFetch } from '@/lib/api/bearer-auth';

const createClient = jest.fn();
jest.mock('@supabase/supabase-js', () => ({ createClient: (...args: unknown[]) => createClient(...args) }));
jest.mock('@baseball/database', () => ({ getProfileByHandle: jest.fn(async () => null) }));
jest.mock('next/image', () => ({ __esModule: true, default: () => null }));
jest.mock('../VideoEmbed', () => ({ VideoEmbed: () => null }));
jest.mock('../PrintProfileButton', () => ({ PrintProfileButton: () => null }));
jest.mock('../../../(app)/players/me/CareerStats', () => ({ CareerStats: () => null }));

describe('public player profile freshness', () => {
  beforeEach(() => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key';
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://db.example.com';
    createClient.mockReturnValue({});
  });

  it('should render on every request', async () => {
    const page = await import('../page');
    expect(page.dynamic).toBe('force-dynamic');
  });

  it('should read the database without the fetch cache', async () => {
    const page = await import('../page');
    await page.generateMetadata({ params: { handle: 'someone' } });
    expect(createClient).toHaveBeenCalledWith(
      'https://db.example.com',
      'service-key',
      expect.objectContaining({ global: { fetch: noStoreFetch } }),
    );
  });
});

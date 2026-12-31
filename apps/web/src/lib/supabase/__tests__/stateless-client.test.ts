import { readdirSync, readFileSync } from 'fs';
import { join, relative } from 'path';
import { createClient as createSupabaseClient, type SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '../stateless-client';

const URL = 'http://localhost:54321';
const SRC = join(__dirname, '../../..');

/** How many repeating timers a client leaves running once its auth has started. */
async function timersStartedBy(create: () => SupabaseClient): Promise<number> {
  const setIntervalSpy = jest.spyOn(global, 'setInterval');
  try {
    const client = create();
    await client.auth.getSession();
    await new Promise((resolve) => setTimeout(resolve, 20));
    return setIntervalSpy.mock.results.length;
  } finally {
    setIntervalSpy.mock.results.forEach(({ value }) => clearInterval(value));
    setIntervalSpy.mockRestore();
  }
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sourceFiles(path);
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

describe('stateless Supabase client', () => {
  it('starts no token refresh timer, which would keep every client in memory', async () => {
    // The library's own default does start one, so this check can see the leak.
    expect(await timersStartedBy(() => createSupabaseClient(URL, 'key'))).toBe(1);
    expect(await timersStartedBy(() => createClient(URL, 'key'))).toBe(0);
  });

  it('starts none even when the caller asks for it', async () => {
    const create = () =>
      createClient(URL, 'key', { auth: { autoRefreshToken: true, persistSession: true } });
    expect(await timersStartedBy(create)).toBe(0);
  });

  it("sends the caller's key through the caller's fetch", async () => {
    const fetchMock = jest.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) => new Response('[]', { status: 200 }),
    );
    const client = createClient(URL, 'service-key', { global: { fetch: fetchMock } });
    await client.from('teams').select('id');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const headers = new Headers(fetchMock.mock.calls[0][1]?.headers);
    expect(headers.get('apikey')).toBe('service-key');
    expect(headers.get('authorization')).toBe('Bearer service-key');
  });

  it('is the only file in the web app that creates a supabase-js client directly', () => {
    const direct = sourceFiles(SRC)
      .filter((path) => {
        const imports = readFileSync(path, 'utf8').match(
          /import\s[^;]*?from\s+['"]@supabase\/supabase-js['"]/g,
        );
        return imports?.some((statement) => /\bcreateClient\b|\*\s+as\b/.test(statement));
      })
      .map((path) => relative(SRC, path));
    expect(direct).toEqual(['lib/supabase/stateless-client.ts']);
  });
});

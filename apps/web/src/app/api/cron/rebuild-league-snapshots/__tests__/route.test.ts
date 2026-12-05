import { NextRequest } from 'next/server';
import { GET } from '../route';
import { reportError } from '@/lib/errors/report-error';
import { recomputeLeagueSnapshot } from '@/lib/league-snapshot/recompute';
import { listLeagueSeasons } from '@/lib/league-snapshot/season';
import { listImportedSeasons, rebuildImportedSeasonSnapshot } from '@/lib/league-snapshot/imported/rebuild-imported';

jest.mock('@/lib/errors/report-error', () => ({ reportError: jest.fn() }));
jest.mock('@/lib/league-snapshot/recompute', () => ({ recomputeLeagueSnapshot: jest.fn() }));
jest.mock('@/lib/league-snapshot/season', () => ({ listLeagueSeasons: jest.fn() }));
jest.mock('@/lib/league-snapshot/imported/rebuild-imported', () => ({
  listImportedSeasons: jest.fn().mockResolvedValue([]),
  rebuildImportedSeasonSnapshot: jest.fn(),
}));

/** A chainable query: `.eq()` returns itself and awaiting it yields the result. */
function query(result: unknown) {
  const q: Record<string, unknown> = {
    eq: () => q,
    then: (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve),
  };
  return q;
}

jest.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: (table: string) => ({
      select: () =>
        table === 'leagues'
          ? Promise.resolve({ data: [{ id: 'league-1' }, { id: 'league-2' }], error: null })
          : query({ data: [{ team_id: 't1' }], error: null }),
    }),
  }),
}));

beforeEach(() => {
  jest.clearAllMocks();
  process.env.CRON_SECRET = 'secret';
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('GET /api/cron/rebuild-league-snapshots', () => {
  it('should report a failed league as cron.rebuild and keep sweeping the rest', async () => {
    (listLeagueSeasons as jest.Mock).mockResolvedValue(['Spring 2027']);
    (recomputeLeagueSnapshot as jest.Mock).mockRejectedValueOnce(new Error('bad league'));

    const res = await GET(
      new NextRequest('https://example.com/api/cron/rebuild-league-snapshots', {
        headers: { authorization: 'Bearer secret' },
      }),
    );

    expect(reportError).toHaveBeenCalledWith('cron.rebuild', expect.objectContaining({ message: 'bad league' }), {
      details: { leagueId: 'league-1' },
    });
    expect(await res.json()).toEqual({ ok: true, rebuilt: 1 });
  });

  it('should rebuild every imported season of each league', async () => {
    (listLeagueSeasons as jest.Mock).mockResolvedValue([]);
    (listImportedSeasons as jest.Mock).mockImplementation(async (_db: unknown, leagueId: string) =>
      leagueId === 'league-1' ? ['Summer 2009', 'Summer 2008'] : [],
    );

    const res = await GET(
      new NextRequest('https://example.com/api/cron/rebuild-league-snapshots', {
        headers: { authorization: 'Bearer secret' },
      }),
    );

    expect((rebuildImportedSeasonSnapshot as jest.Mock).mock.calls.map((call) => call.slice(1))).toEqual([
      ['league-1', 'Summer 2009'],
      ['league-1', 'Summer 2008'],
    ]);
    expect(await res.json()).toEqual({ ok: true, rebuilt: 2 });
  });

  it('should keep rebuilding imported seasons after one fails, and count only the ones rebuilt', async () => {
    (listLeagueSeasons as jest.Mock).mockResolvedValue([]);
    (listImportedSeasons as jest.Mock).mockImplementation(async (_db: unknown, leagueId: string) =>
      leagueId === 'league-1' ? ['Summer 2009', 'Summer 2008'] : [],
    );
    (rebuildImportedSeasonSnapshot as jest.Mock).mockRejectedValueOnce(new Error('season broke'));

    const res = await GET(
      new NextRequest('https://example.com/api/cron/rebuild-league-snapshots', {
        headers: { authorization: 'Bearer secret' },
      }),
    );

    expect((rebuildImportedSeasonSnapshot as jest.Mock).mock.calls.map((call) => call[2])).toEqual(['Summer 2009', 'Summer 2008']);
    expect(reportError).toHaveBeenCalledWith('cron.rebuild', expect.objectContaining({ message: 'season broke' }), {
      details: { leagueId: 'league-1', season: 'Summer 2009', source: 'import' },
    });
    expect(await res.json()).toEqual({ ok: true, rebuilt: 1 });
  });
});

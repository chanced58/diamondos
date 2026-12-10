import { mockColumn, mockSnapshotSeasons } from './mock-snapshot-seasons';

jest.mock('server-only', () => ({}));

type Row = Record<string, unknown>;
let tables: Record<string, Row[]> = {};
let belongsTo: Set<string> = new Set();

/** In-memory client: eq / in filters, range paging, maybeSingle, and the seasons RPC. */
function fakeClient() {
  return {
    from(table: string) {
      const filters: Array<(row: Row) => boolean> = [];
      let range: [number, number] | null = null;
      const rows = () => {
        const all = (tables[table] ?? []).filter((row) => filters.every((f) => f(row)));
        return range ? all.slice(range[0], range[1] + 1) : all;
      };
      const builder: Record<string, unknown> = {
        select: () => builder,
        order: () => builder,
        limit: () => builder,
        eq: (column: string, value: unknown) => {
          filters.push((row) => mockColumn(row, column) === value);
          return builder;
        },
        in: (column: string, values: unknown[]) => {
          filters.push((row) => values.includes(mockColumn(row, column)));
          return builder;
        },
        is: (column: string, value: unknown) => {
          filters.push((row) => (row[column] ?? null) === value);
          return builder;
        },
        range: (from: number, to: number) => {
          range = [from, to];
          return builder;
        },
        maybeSingle: () => Promise.resolve({ data: rows()[0] ?? null, error: null }),
        then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: rows(), error: null }).then(resolve),
      };
      return builder;
    },
    rpc: (_name: string, args: { p_league_id: string }) => Promise.resolve(mockSnapshotSeasons(tables, args.p_league_id)),
  };
}

jest.mock('@supabase/supabase-js', () => ({ createClient: () => fakeClient() }));
jest.mock('../player-access', () => ({
  leaguesUserBelongsTo: (_db: unknown, _user: string, ids: string[]) =>
    Promise.resolve(new Set(ids.filter((id) => belongsTo.has(id)))),
}));

let adminOf: Set<string> = new Set();
jest.mock('@/lib/services/league-admin/authorize', () => ({
  authorizeLeagueStaff: (_db: unknown, user: string, leagueId: string) =>
    Promise.resolve(
      adminOf.has(`${user}|${leagueId}`)
        ? { ok: true, data: { league: { id: leagueId, name: 'L' }, role: 'league_admin', isLeagueAdmin: true } }
        : { ok: false, code: 'forbidden', error: 'no' },
    ),
}));
/** Whether combines feed the page player (the summaries the combine tool lists). */
let hasCombines = true;
jest.mock('@/lib/services/league-admin/player-merges', () => ({
  loadPlayerMergeSummaries: (_db: unknown, leagueId: string, playerId: string) =>
    Promise.resolve(
      hasCombines
        ? [{ id: 'm1', duplicatePlayerId: 'dup', duplicateName: 'Bob', seasons: null, createdAt: 'x', createdByName: null, leagueId, playerId }]
        : [],
    ),
}));

import { getPlayerMeta, getPlayerPageData } from '../player-load';

function leagueRow(id: string, over: Row = {}): Row {
  return {
    id,
    slug: id.toLowerCase(),
    name: `League ${id}`,
    visibility: 'public',
    players_may_be_minors: false,
    home_theme: null,
    scoring_settings: {},
    ...over,
  };
}

function snap(over: Row): Row[] {
  const base: Row = {
    league_id: 'L1',
    season: 'Spring 2025',
    source: 'live',
    player_id: 'p1',
    team_id: 't1',
    opponent_team_id: null,
    team_name: 'Hawks',
    first_name: 'Jordan',
    last_name: 'Smith',
    public_opt_out: false,
    stats: { hits: 3, atBats: 9, avg: 0.333 },
    plate_appearances: 10,
    innings_pitched_outs: 0,
    ...over,
  };
  return [{ ...base, scope: 'team' }, { ...base, scope: 'season' }];
}

beforeEach(() => {
  belongsTo = new Set();
  adminOf = new Set();
  hasCombines = true;
  tables = {
    leagues: [leagueRow('L1'), leagueRow('L2')],
    players: [{ id: 'p1', user_id: null }],
    league_player_stat_snapshot: snap({}),
  };
});

const seasonsOf = (data: Awaited<ReturnType<typeof getPlayerPageData>>) =>
  'ok' in data ? data.batting?.rows.filter((r) => r.kind === 'season').map((r) => `${r.league?.name}:${r.season}`) : null;

describe('getPlayerPageData', () => {
  it('should show a public player their seasons with a masked name', async () => {
    const data = await getPlayerPageData('l1', 'p1', null);
    expect(data).toMatchObject({ ok: true, player: { name: 'Jordan S.', currentTeam: { name: 'Hawks' } } });
    expect(seasonsOf(data)).toEqual(['League L1:Spring 2025']);
  });

  it('should 404 a player with no line in this league', async () => {
    tables.league_player_stat_snapshot = snap({ league_id: 'L2' });
    await expect(getPlayerPageData('l1', 'p1', null)).resolves.toEqual({ notFound: true });
  });

  it('should 404 an unknown league', async () => {
    await expect(getPlayerPageData('nope', 'p1', null)).resolves.toEqual({ notFound: true });
  });

  it('should ask a signed-out viewer to sign in for a minors league', async () => {
    tables.leagues = [leagueRow('L1', { players_may_be_minors: true })];
    await expect(getPlayerPageData('l1', 'p1', null)).resolves.toMatchObject({ blocked: 'sign_in', slug: 'l1' });
  });

  it('should ask a signed-out viewer to sign in for a signed-in-only league', async () => {
    tables.leagues = [leagueRow('L1', { visibility: 'signed_in' })];
    await expect(getPlayerPageData('l1', 'p1', null)).resolves.toMatchObject({ blocked: 'sign_in' });
  });

  it('should tell a non-member the page is for league members', async () => {
    tables.leagues = [leagueRow('L1', { players_may_be_minors: true })];
    await expect(getPlayerPageData('l1', 'p1', 'u1')).resolves.toMatchObject({ blocked: 'members_only' });
  });

  it('should show a member a minors league player with the full name', async () => {
    tables.leagues = [leagueRow('L1', { players_may_be_minors: true })];
    belongsTo = new Set(['L1']);
    await expect(getPlayerPageData('l1', 'p1', 'u1')).resolves.toMatchObject({ ok: true, player: { name: 'Jordan Smith' } });
  });

  it('should pull in a record linked to the same account from another league', async () => {
    tables.players = [{ id: 'p1', user_id: 'acct' }, { id: 'p9', user_id: 'acct' }];
    tables.league_player_stat_snapshot = [...snap({}), ...snap({ league_id: 'L2', player_id: 'p9', season: 'Fall 2025' })];
    const data = await getPlayerPageData('l1', 'p1', null);
    expect(seasonsOf(data)).toEqual(['League L1:Spring 2025', 'League L2:Fall 2025']);
  });

  it("should leave out another league's seasons when it is minors and the viewer is not in it", async () => {
    tables.leagues = [leagueRow('L1'), leagueRow('L2', { players_may_be_minors: true })];
    tables.players = [{ id: 'p1', user_id: 'acct' }, { id: 'p9', user_id: 'acct' }];
    tables.league_player_stat_snapshot = [...snap({}), ...snap({ league_id: 'L2', player_id: 'p9', season: 'Fall 2025' })];
    const data = await getPlayerPageData('l1', 'p1', 'u1');
    expect(seasonsOf(data)).toEqual(['League L1:Spring 2025']);
  });

  it('should drop the account join for the public when any record opted out', async () => {
    tables.players = [{ id: 'p1', user_id: 'acct' }, { id: 'p9', user_id: 'acct' }];
    tables.league_player_stat_snapshot = [
      ...snap({}),
      ...snap({ league_id: 'L2', player_id: 'p9', season: 'Fall 2025', public_opt_out: true }),
      ...snap({ league_id: 'L2', player_id: 'p9', season: 'Fall 2026' }),
    ];
    const data = await getPlayerPageData('l1', 'p1', null);
    expect(seasonsOf(data)).toEqual(['League L1:Spring 2025']);
  });

  it('should 404 for the public when every line in this league opted out', async () => {
    tables.league_player_stat_snapshot = snap({ public_opt_out: true });
    await expect(getPlayerPageData('l1', 'p1', null)).resolves.toEqual({ notFound: true });
  });

  it('should show an opted-out player to a signed-in viewer', async () => {
    tables.league_player_stat_snapshot = snap({ public_opt_out: true });
    await expect(getPlayerPageData('l1', 'p1', 'u1')).resolves.toMatchObject({ ok: true });
  });

  it('should read every page of a player with more than one page of lines', async () => {
    const many: Row[] = [];
    for (let year = 1000; year < 1700; year += 1) many.push(...snap({ season: `Spring ${year}` }));
    tables.league_player_stat_snapshot = many;
    const data = await getPlayerPageData('l1', 'p1', null);
    expect(seasonsOf(data)).toHaveLength(700);
  });
});

describe('getPlayerMeta', () => {
  it('should name a listed player of a public league', async () => {
    await expect(getPlayerMeta('l1', 'p1')).resolves.toEqual({ leagueName: 'League L1', publicName: 'Jordan S.', private: false });
  });

  it('should not name a player of a minors league', async () => {
    tables.leagues = [leagueRow('L1', { players_may_be_minors: true })];
    await expect(getPlayerMeta('l1', 'p1')).resolves.toMatchObject({ publicName: null, private: true });
  });

  it('should not name a player of a signed-in-only league', async () => {
    tables.leagues = [leagueRow('L1', { visibility: 'signed_in' })];
    await expect(getPlayerMeta('l1', 'p1')).resolves.toMatchObject({ publicName: null, private: true });
  });

  it('should not name an opted-out player', async () => {
    tables.league_player_stat_snapshot = snap({ public_opt_out: true });
    await expect(getPlayerMeta('l1', 'p1')).resolves.toMatchObject({ publicName: null });
  });
});

describe('getPlayerPageData combine tool', () => {
  it('should give league admins the combine tool and its combines', async () => {
    adminOf = new Set(['admin-1|L1']);
    const data = await getPlayerPageData('l1', 'p1', 'admin-1');
    expect(data).toMatchObject({ ok: true, admin: { leagueId: 'L1', merges: [{ id: 'm1', duplicateName: 'Bob' }] } });
  });

  it('should not give a league manager or the public the combine tool', async () => {
    expect(await getPlayerPageData('l1', 'p1', 'manager-1')).toMatchObject({ ok: true, admin: null });
    expect(await getPlayerPageData('l1', 'p1', null)).toMatchObject({ ok: true, admin: null });
  });

  it('should redirect a fully combined duplicate to its kept player', async () => {
    tables.league_player_stat_snapshot = snap({ player_id: 'k1' });
    tables.league_player_merges = [
      { id: 'm1', league_id: 'L1', source_player_id: 'p1', target_player_id: 'k1', seasons: null, undone_at: null },
    ];
    await expect(getPlayerPageData('l1', 'p1', null)).resolves.toEqual({ redirectTo: 'k1' });
  });

  it('should still 404 a player combined into two different players', async () => {
    tables.league_player_stat_snapshot = snap({ player_id: 'k1' });
    tables.league_player_merges = [
      { id: 'm1', league_id: 'L1', source_player_id: 'p1', target_player_id: 'k1', seasons: ['Spring 2024'], undone_at: null },
      { id: 'm2', league_id: 'L1', source_player_id: 'p1', target_player_id: 'k2', seasons: ['Spring 2025'], undone_at: null },
    ];
    await expect(getPlayerPageData('l1', 'p1', null)).resolves.toEqual({ notFound: true });
  });

  it('should redirect a duplicate to the end of its combine chain', async () => {
    tables.league_player_stat_snapshot = snap({ player_id: 'k2' });
    tables.league_player_merges = [
      { id: 'm1', league_id: 'L1', source_player_id: 'p1', target_player_id: 'k1', seasons: ['Spring 2024'], undone_at: null },
      { id: 'm2', league_id: 'L1', source_player_id: 'k1', target_player_id: 'k2', seasons: ['Spring 2024'], undone_at: null },
    ];
    await expect(getPlayerPageData('l1', 'p1', null)).resolves.toEqual({ redirectTo: 'k2' });
  });

  it('should 404 a duplicate whose seasons end at different players down the chain', async () => {
    tables.league_player_stat_snapshot = snap({ player_id: 'k2' });
    tables.league_player_merges = [
      { id: 'm1', league_id: 'L1', source_player_id: 'p1', target_player_id: 'k1', seasons: null, undone_at: null },
      { id: 'm2', league_id: 'L1', source_player_id: 'k1', target_player_id: 'k2', seasons: ['Spring 2024'], undone_at: null },
    ];
    await expect(getPlayerPageData('l1', 'p1', null)).resolves.toEqual({ notFound: true });
  });

  it('should not redirect through an undone combine', async () => {
    tables.league_player_stat_snapshot = snap({ player_id: 'k1' });
    tables.league_player_merges = [
      { id: 'm1', league_id: 'L1', source_player_id: 'p1', target_player_id: 'k1', seasons: null, undone_at: '2026-12-01T00:00:00Z' },
    ];
    await expect(getPlayerPageData('l1', 'p1', null)).resolves.toEqual({ notFound: true });
  });
});

describe('getPlayerPageData for a kept player with nothing shown here', () => {
  // k1 is registered with no stats; a duplicate's imported line was combined
  // into k1 for Spring 2025, which the league shows from live play.
  function keptWithImportOnly() {
    tables.players = [
      { id: 'p1', user_id: null },
      { id: 'k1', user_id: null, first_name: 'Robert', last_name: 'Smith' },
    ];
    tables.league_player_stat_snapshot = [...snap({}), ...snap({ player_id: 'k1', source: 'import', first_name: 'Bob', last_name: '' })];
  }

  it('should give a league admin the page with the combine tool and no stats', async () => {
    keptWithImportOnly();
    adminOf = new Set(['admin-1|L1']);
    const data = await getPlayerPageData('l1', 'k1', 'admin-1');
    expect(data).toMatchObject({
      ok: true,
      player: { name: 'Robert Smith', currentTeam: null },
      admin: { leagueId: 'L1', merges: [{ id: 'm1' }] },
      batting: null,
      pitching: null,
    });
  });

  it('should give a league admin the page of a kept player with no snapshot line at all', async () => {
    tables.players = [{ id: 'k1', user_id: null, first_name: 'Robert', last_name: 'Smith' }];
    adminOf = new Set(['admin-1|L1']);
    await expect(getPlayerPageData('l1', 'k1', 'admin-1')).resolves.toMatchObject({ ok: true, player: { name: 'Robert Smith' } });
  });

  it('should still 404 for the public and for staff who are not admins', async () => {
    keptWithImportOnly();
    await expect(getPlayerPageData('l1', 'k1', null)).resolves.toEqual({ notFound: true });
    await expect(getPlayerPageData('l1', 'k1', 'manager-1')).resolves.toEqual({ notFound: true });
  });

  it('should still 404 for an admin when no combine feeds the player', async () => {
    keptWithImportOnly();
    adminOf = new Set(['admin-1|L1']);
    hasCombines = false;
    await expect(getPlayerPageData('l1', 'k1', 'admin-1')).resolves.toEqual({ notFound: true });
  });

  it('should not name the player in the metadata when no line names them', async () => {
    tables.players = [{ id: 'k1', user_id: null, first_name: 'Robert', last_name: 'Smith' }];
    await expect(getPlayerMeta('l1', 'k1')).resolves.toMatchObject({ publicName: null });
  });
});

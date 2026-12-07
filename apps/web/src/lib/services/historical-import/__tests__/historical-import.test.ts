import type { SupabaseClient } from '@supabase/supabase-js';
import { fakeDb, type FakeCall, type FakeResult } from '../../__tests__/fake-db';
import { authorizeImportActor } from '../authorize';
import { reportError } from '@/lib/errors/report-error';
import { rebuildImportedSeasonSnapshot } from '@/lib/league-snapshot/imported/rebuild-imported';
import {
  analyzeHistoricalImport,
  commitHistoricalImport,
  listImportLeagues,
  loadImportPortal,
  previewHistoricalImport,
  previewImportPlayers,
  rollbackHistoricalImport,
} from '../historical-import';

jest.mock('@/lib/errors/report-error', () => ({ reportError: jest.fn() }));
jest.mock('@/lib/league-snapshot/imported/rebuild-imported', () => ({
  ...jest.requireActual('@/lib/league-snapshot/imported/rebuild-imported'),
  rebuildImportedSeasonSnapshot: jest.fn(),
}));

const ACTOR = '11111111-1111-4111-8111-111111111111';
const LEAGUE_ID = '22222222-2222-4222-8222-222222222222';
const BATCH_ID = '33333333-3333-4333-8333-333333333333';
const TEAM_ID = '44444444-4444-4444-8444-444444444444';
const HISTORICAL_ID = '55555555-5555-4555-8555-555555555555';
const PLAYER_ID = '66666666-6666-4666-8666-666666666666';
const OTHER_PLAYER_ID = '77777777-7777-4777-8777-777777777777';
const MEMBER_OPPONENT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ROSTER_RECORD_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const BATTING = [
  'No,Name,Team,G,PA,AB,R,H,2B,3B,HR,RBI,HBP,BB,SO,SacB,SacF,SB,CS,AVG,OBP,SLG,OPS',
  '5,"Lovelace, Ada",Comets,17,74,45,18,20,0,2,1,13,3,17,7,2,7,2,0,.444,.556,.600,1.156',
  ',Zed,Rockets*,2,9,9,2,2,0,0,0,0,0,0,2,0,0,0,0,.222,.222,.222,.444',
].join('\n');
const PITCHING = [
  'No,Name,Team,G,GS,CG,W,L,SV,SVO,INN,BF,H,R,ER,HR,HBP,BB,IBB,SO,WHIP,WP,OBA,ERA',
  '5,"Lovelace, Ada",Comets,3,3,0,1,2,0,0,6.1,33,6,8,6,0,2,6,0,3,1.89,1,.240,8.53',
].join('\n');

const STORED = JSON.stringify([
  { path: `${LEAGUE_ID}/${BATCH_ID}/0-batting.csv`, name: 'batting.csv' },
  { path: `${LEAGUE_ID}/${BATCH_ID}/1-pitching.csv`, name: 'pitching.csv' },
]);
const BATCH = { id: BATCH_ID, league_id: LEAGUE_ID, source_platform: 'home_team', storage_path: STORED, status: 'previewed' };
const SEASON = { seasonYear: 2009, seasonLabel: 'Summer 2009' };
/** Earlier completed imports: one of this season under another label, one of another season. */
const EARLIER_SAME_SEASON = {
  id: 'earlier-summer', league_id: LEAGUE_ID, status: 'completed', committed_at: '2026-01-01T00:00:00Z',
  mapping: { season: { seasonYear: 2009, seasonLabel: 'Summer' } },
};
const EARLIER_OTHER_SEASON = {
  id: 'earlier-2008', league_id: LEAGUE_ID, status: 'completed', committed_at: '2026-01-02T00:00:00Z',
  mapping: { season: { seasonYear: 2008, seasonLabel: 'Summer 2008' } },
};
const MAPPED = { mappings: {}, includedFiles: ['batting.csv', 'pitching.csv'] };

type Access = 'platform' | 'league_admin' | 'none';

function accessResults(access: Access): Record<string, FakeResult | ((call: FakeCall) => FakeResult)> {
  return {
    'leagues.select': { data: { id: LEAGUE_ID, name: 'Valley MSBL', setup_completed_at: '2026-01-01T00:00:00Z' } },
    'user_profiles.select': { data: { is_platform_admin: access === 'platform' } },
    'league_staff.select': { data: access === 'league_admin' ? [{ role: 'league_admin' }] : [] },
  };
}

/** fakeDb plus the storage and rpc calls the import service makes. */
function importDb(
  results: Record<string, FakeResult | FakeResult[] | ((call: FakeCall) => FakeResult)>,
  rpcResults: Record<string, FakeResult> = {},
  battingCsv: string = BATTING,
  extraFiles: Record<string, string> = {},
) {
  const { db, calls } = fakeDb(results);
  const files: Record<string, string> = {
    [`${LEAGUE_ID}/${BATCH_ID}/0-batting.csv`]: battingCsv,
    [`${LEAGUE_ID}/${BATCH_ID}/1-pitching.csv`]: PITCHING,
    ...extraFiles,
  };
  const uploads: string[] = [];
  const removed: string[][] = [];
  const rpc = jest.fn(async (name: string, args: Record<string, unknown>) => {
    void args;
    return { data: null, error: null, ...(rpcResults[name] ?? {}) };
  });
  const storage = {
    from: () => ({
      upload: jest.fn(async (path: string) => {
        uploads.push(path);
        return { error: null };
      }),
      download: jest.fn(async (path: string) =>
        files[path] ? { data: new Blob([files[path]]), error: null } : { data: null, error: new Error('missing') },
      ),
      remove: jest.fn(async (paths: string[]) => {
        removed.push(paths);
        return { error: null };
      }),
    }),
  };
  const client = Object.assign(db as object, { rpc, storage }) as unknown as SupabaseClient;
  const rpcCall = (name: string) => rpc.mock.calls.find((c) => c[0] === name)?.[1];
  return { db: client, calls, uploads, removed, rpc, rpcCall };
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('authorizeImportActor', () => {
  it('lets a platform admin with no league seat in', async () => {
    const { db } = importDb(accessResults('platform'));
    await expect(authorizeImportActor(db, ACTOR, LEAGUE_ID)).resolves.toEqual({
      ok: true,
      data: { league: { id: LEAGUE_ID, name: 'Valley MSBL', setupComplete: true }, isPlatformAdmin: true },
    });
  });

  it('lets a league admin in, reading only their active admin seat in this league', async () => {
    const { db, calls } = importDb(accessResults('league_admin'));
    await expect(authorizeImportActor(db, ACTOR, LEAGUE_ID)).resolves.toMatchObject({ ok: true });
    expect(calls.find((c) => c.table === 'league_staff')?.filters).toEqual({
      league_id: LEAGUE_ID,
      user_id: ACTOR,
      is_active: true,
      role: 'league_admin',
    });
    expect(calls.find((c) => c.table === 'user_profiles')?.filters).toEqual({ id: ACTOR });
  });

  it('answers not found to anyone else, and for a league that does not exist', async () => {
    const { db } = importDb(accessResults('none'));
    await expect(authorizeImportActor(db, ACTOR, LEAGUE_ID)).resolves.toMatchObject({ ok: false, code: 'not_found' });

    const missing = importDb({ ...accessResults('platform'), 'leagues.select': { data: null } });
    await expect(authorizeImportActor(missing.db, ACTOR, LEAGUE_ID)).resolves.toMatchObject({
      ok: false,
      code: 'not_found',
    });
  });
});

describe('analyzeHistoricalImport', () => {
  const files = [
    { name: 'MSBL_Summer_2009_Batting_Stats.csv', bytes: BATTING },
    { name: 'MSBL_Summer_2009_Pitching_Stats.csv', bytes: PITCHING },
  ];

  it('stores the files, classifies each and proposes its mapping', async () => {
    const { db, uploads, calls } = importDb({
      ...accessResults('platform'),
      'import_batches.insert': { data: { id: BATCH_ID } },
    });

    const result = await analyzeHistoricalImport(db, ACTOR, { leagueId: LEAGUE_ID, sourcePlatform: 'home_team', files });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.files.map((f) => [f.fileName, f.statKind, f.rowCount])).toEqual([
      ['MSBL_Summer_2009_Batting_Stats.csv', 'batting', 2],
      ['MSBL_Summer_2009_Pitching_Stats.csv', 'pitching', 1],
    ]);
    expect(result.data.files[1].proposedMapping).toMatchObject({ H: 'pit_h', INN: 'pit_ip', G: 'pit_g' });
    expect(result.data.seasonGuess).toEqual({ seasonYear: 2009, seasonLabel: 'Summer 2009' });
    expect(uploads).toEqual([
      `${LEAGUE_ID}/${BATCH_ID}/0-MSBL_Summer_2009_Batting_Stats.csv`,
      `${LEAGUE_ID}/${BATCH_ID}/1-MSBL_Summer_2009_Pitching_Stats.csv`,
    ]);
    const update = calls.find((c) => c.table === 'import_batches' && c.op === 'update');
    expect(update?.payload).toMatchObject({ status: 'previewed', detected_categories: ['player_stats'] });
  });

  it('refuses two files with the same name and an unknown platform', async () => {
    const { db } = importDb(accessResults('platform'));
    await expect(
      analyzeHistoricalImport(db, ACTOR, {
        leagueId: LEAGUE_ID,
        sourcePlatform: 'home_team',
        files: [files[0], files[0]],
      }),
    ).resolves.toMatchObject({ ok: false, code: 'invalid' });
    await expect(
      analyzeHistoricalImport(db, ACTOR, { leagueId: LEAGUE_ID, sourcePlatform: 'gamechanger', files }),
    ).resolves.toMatchObject({ ok: false, code: 'invalid' });
  });

  it("names the league's setup when the database refuses the batch because setup was cleared meanwhile", async () => {
    const { db, uploads } = importDb({
      ...accessResults('platform'),
      'import_batches.insert': { error: { message: 'LEAGUE_NOT_SET_UP' } },
    });

    await expect(
      analyzeHistoricalImport(db, ACTOR, { leagueId: LEAGUE_ID, sourcePlatform: 'home_team', files }),
    ).resolves.toEqual({ ok: false, code: 'conflict', error: 'Finish setting up this league before importing its history.' });
    expect(uploads).toEqual([]);
  });

  it('removes the uploaded files and fails the batch when it cannot record them', async () => {
    const { db, uploads, removed, calls } = importDb({
      ...accessResults('platform'),
      'import_batches.insert': { data: { id: BATCH_ID } },
      'import_batches.update': [{ error: { message: 'write failed' } }, { data: null }],
    });

    const result = await analyzeHistoricalImport(db, ACTOR, { leagueId: LEAGUE_ID, sourcePlatform: 'home_team', files });

    expect(result).toMatchObject({ ok: false, code: 'failed' });
    expect(removed).toEqual([uploads]);
    const statuses = calls
      .filter((c) => c.table === 'import_batches' && c.op === 'update')
      .map((c) => (c.payload as { status: string }).status);
    expect(statuses).toEqual(['previewed', 'failed']);
  });

  it('carries on when the manifest write answered with an error but landed', async () => {
    const { db, uploads, removed } = importDb({
      ...accessResults('platform'),
      'import_batches.insert': { data: { id: BATCH_ID } },
      'import_batches.update': { error: { message: 'response lost' } },
      'import_batches.select': () => ({
        data: {
          storage_path: JSON.stringify([
            { path: `${LEAGUE_ID}/${BATCH_ID}/0-MSBL_Summer_2009_Batting_Stats.csv`, name: 'MSBL_Summer_2009_Batting_Stats.csv' },
            { path: `${LEAGUE_ID}/${BATCH_ID}/1-MSBL_Summer_2009_Pitching_Stats.csv`, name: 'MSBL_Summer_2009_Pitching_Stats.csv' },
          ]),
        },
      }),
    });

    const result = await analyzeHistoricalImport(db, ACTOR, { leagueId: LEAGUE_ID, sourcePlatform: 'home_team', files });

    expect(result).toMatchObject({ ok: true, data: { batchId: BATCH_ID } });
    expect(uploads).toHaveLength(2);
    expect(removed).toEqual([]);
  });

  it('keeps the files when it cannot tell whether the manifest write landed', async () => {
    const { db, removed } = importDb({
      ...accessResults('platform'),
      'import_batches.insert': { data: { id: BATCH_ID } },
      'import_batches.update': { error: { message: 'write failed' } },
      'import_batches.select': { error: { message: 'read failed' } },
    });

    const result = await analyzeHistoricalImport(db, ACTOR, { leagueId: LEAGUE_ID, sourcePlatform: 'home_team', files });

    expect(result).toMatchObject({ ok: false, code: 'failed' });
    expect(removed).toEqual([]);
  });

  it('refuses someone who may not import, before storing anything', async () => {
    const { db, uploads } = importDb(accessResults('none'));
    await expect(
      analyzeHistoricalImport(db, ACTOR, { leagueId: LEAGUE_ID, sourcePlatform: 'home_team', files }),
    ).resolves.toMatchObject({ ok: false, code: 'not_found' });
    expect(uploads).toEqual([]);
  });
});

/** Results for preview and commit: the batch, the league's teams and players. */
function leagueResults(batch: Record<string, unknown> = BATCH, earlierBatches: unknown[] = []) {
  return {
    ...accessResults('platform'),
    // The batch itself, or (status = completed) earlier imports' saved team choices.
    'import_batches.select': (call: FakeCall): FakeResult =>
      call.filters.status === 'completed' ? { data: earlierBatches } : { data: batch },
    'import_batches.update': { data: [{ id: BATCH_ID }] },
    'league_members.select': {
      data: [{ team_id: TEAM_ID, opponent_team_id: null, teams: { id: TEAM_ID, name: 'Comets' }, opponent_teams: null }],
    } as FakeResult,
    'opponent_teams.select': { data: [] } as FakeResult,
    'player_external_ids.select': { data: [] } as FakeResult,
    // Comets' current roster: Ada.
    'player_team_memberships.select': {
      data: [{ player_id: PLAYER_ID, players: { id: PLAYER_ID, first_name: 'Ada', last_name: 'Lovelace', jersey_number: 5 } }],
    } as FakeResult,
    // Players earlier imports put on a team: none by default.
    'historical_player_game_stats.select': { data: [], count: 0 } as FakeResult,
    'players.select': { data: [] } as FakeResult,
  };
}

function mappingsFor() {
  return {
    'batting.csv': {
      No: 'jerseyNumber', Name: 'fullName', Team: 'teamName', G: 'gamesPlayed', PA: 'bat_pa', AB: 'bat_ab',
      R: 'bat_r', H: 'bat_h', AVG: 'check_avg',
    },
    'pitching.csv': {
      No: 'jerseyNumber', Name: 'fullName', Team: 'teamName', G: 'pit_g', W: 'pit_w', L: 'pit_l', INN: 'pit_ip',
      H: 'pit_h', R: 'pit_r', ER: 'pit_er', BB: 'pit_bb', WHIP: 'check_whip',
    },
  };
}

describe('previewHistoricalImport', () => {
  it('suggests the league team of the same name, and a new historical team otherwise', async () => {
    const { db } = importDb(leagueResults());

    const result = await previewHistoricalImport(db, ACTOR, {
      batchId: BATCH_ID,
      leagueId: LEAGUE_ID,
      ...MAPPED,
      mappings: mappingsFor(),
      seasonContext: SEASON,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.sourceTeams.map((t) => [t.name, t.marked, t.suggestion])).toEqual([
      ['Comets', false, { kind: 'team', teamId: TEAM_ID }],
      ['Rockets', true, { kind: 'new_historical', name: 'Rockets', abbreviation: null }],
    ]);
    expect(result.data.issues.filter((i) => i.severity === 'warning')).toEqual([]);
  });

  it('counts the player stat lines earlier imports put in this league for the same season, not other kinds', async () => {
    // Labelled "Summer" with the year 2009: the same season as "Summer 2009".
    const { db, calls } = importDb({
      ...leagueResults(BATCH, [EARLIER_SAME_SEASON, EARLIER_OTHER_SEASON]),
      'historical_player_game_stats.select': { count: 77 },
      'historical_team_game_stats.select': { count: 6 },
      'historical_games.select': { count: 12 },
    });

    const result = await previewHistoricalImport(db, ACTOR, {
      batchId: BATCH_ID,
      leagueId: LEAGUE_ID,
      ...MAPPED,
      mappings: mappingsFor(),
      seasonContext: SEASON,
    });

    // A player stats import adds a second copy only of player lines: standings or games
    // imported for the season before are a different kind and aren't counted.
    expect(result.ok && result.data.alreadyImportedLines).toBe(77);
    expect(calls.find((c) => c.table === 'historical_player_game_stats')?.filters).toEqual({
      league_id: LEAGUE_ID,
      batch_id: ['earlier-summer'],
    });
  });

  it('counts nothing when no earlier import is of the same season', async () => {
    const { db, calls } = importDb({
      ...leagueResults(BATCH, [EARLIER_OTHER_SEASON]),
      'historical_player_game_stats.select': { count: 77 },
    });
    const result = await previewHistoricalImport(db, ACTOR, {
      batchId: BATCH_ID,
      leagueId: LEAGUE_ID,
      ...MAPPED,
      mappings: mappingsFor(),
      seasonContext: SEASON,
    });
    expect(result.ok && result.data.alreadyImportedLines).toBe(0);
    expect(calls.filter((c) => c.table === 'historical_player_game_stats')).toHaveLength(0);
  });
});

describe('previewHistoricalImport game rows with no game id', () => {
  const GAME_LOG = [
    'No,Name,Team,Date,Opponent,PA,AB,R,H',
    '5,"Lovelace, Ada",Comets,6/1/2009,Rockets,4,4,1,2',
    '5,"Lovelace, Ada",Comets,6/8/2009,Owls,4,4,0,1',
  ].join('\n');

  it('counts games an earlier import already has on the same date and opponent', async () => {
    const { db } = importDb(
      {
        ...leagueResults(BATCH, [EARLIER_SAME_SEASON]),
        'historical_player_game_stats.select': (call: FakeCall): FakeResult =>
          'external_game_id is' in call.filters
            ? { data: [{ id: 'h1', game_date: '2009-06-01', opponent_label: 'Rockets' }] }
            : { count: 9 },
        'historical_team_game_stats.select': (call: FakeCall): FakeResult =>
          'external_game_id is' in call.filters ? { data: [] } : { count: 0 },
      },
      {},
      GAME_LOG,
    );
    const mappings: Record<string, Record<string, string>> = mappingsFor();
    mappings['batting.csv'] = { No: 'jerseyNumber', Name: 'fullName', Team: 'teamName', Date: 'gameDate', Opponent: 'opponentLabel', PA: 'bat_pa', AB: 'bat_ab', R: 'bat_r', H: 'bat_h' };

    const result = await previewHistoricalImport(db, ACTOR, {
      batchId: BATCH_ID,
      leagueId: LEAGUE_ID,
      ...MAPPED,
      mappings,
      seasonContext: SEASON,
    });

    expect(result.ok && result.data.ambiguousGames).toBe(1);
  });
});

describe('previewHistoricalImport ERA', () => {
  const LEAGUE_ROW = { id: LEAGUE_ID, name: 'Valley MSBL', setup_completed_at: '2026-01-01T00:00:00Z' };

  function eraWithoutEr() {
    const mappings = mappingsFor();
    const pitching = mappings['pitching.csv'] as Record<string, string>;
    delete pitching.ER;
    pitching.ERA = 'rate_era';
    return mappings;
  }

  it("reads ERA by the league's stat innings when the file has no earned runs", async () => {
    const { db } = importDb({
      ...leagueResults(),
      'leagues.select': { data: { ...LEAGUE_ROW, scoring_settings: { gameLength: { statInnings: 9 } } } },
    });

    const result = await previewHistoricalImport(db, ACTOR, {
      batchId: BATCH_ID,
      leagueId: LEAGUE_ID,
      ...MAPPED,
      mappings: eraWithoutEr(),
      seasonContext: SEASON,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.statInnings).toBe(9);
    expect(result.data.issues.map((i) => i.message)).toEqual(
      expect.arrayContaining([
        "ERA in pitching.csv is read as per 9 innings, the league's setting; the file has no earned runs to check it against.",
        'Earned runs on 1 pitching line in pitching.csv were worked out from ERA.',
      ]),
    );
  });

  it('fails the preview when the league settings cannot be read', async () => {
    const { db } = importDb({
      ...leagueResults(),
      'leagues.select': [{ data: LEAGUE_ROW }, { data: null, error: new Error('boom') }],
    });

    const result = await previewHistoricalImport(db, ACTOR, {
      batchId: BATCH_ID,
      leagueId: LEAGUE_ID,
      ...MAPPED,
      mappings: eraWithoutEr(),
      seasonContext: SEASON,
    });

    expect(result).toMatchObject({ ok: false, code: 'failed' });
  });
});

describe('previewHistoricalImport team suggestions', () => {
  const preview = (results: ReturnType<typeof leagueResults>) =>
    previewHistoricalImport(importDb(results).db, ACTOR, {
      batchId: BATCH_ID,
      leagueId: LEAGUE_ID,
      ...MAPPED,
      mappings: mappingsFor(),
      seasonContext: SEASON,
    });
  const suggestions = (r: Awaited<ReturnType<typeof preview>>) => {
    if (!r.ok) throw new Error(r.error);
    return r.data.sourceTeams.map((t) => [t.name, t.suggestion, t.suggestionReason]);
  };
  const historical = (id: string, name: string) => ({
    data: [{ id, name, is_historical: true, linked_team_id: null }],
  });

  it('says a same-name match is the same name, and a new historical team has no reason', async () => {
    expect(suggestions(await preview(leagueResults()))).toEqual([
      ['Comets', { kind: 'team', teamId: TEAM_ID }, 'same_name'],
      ['Rockets', { kind: 'new_historical', name: 'Rockets', abbreviation: null }, 'none'],
    ]);
  });

  it('suggests what the newest earlier import chose, ahead of the same name', async () => {
    const earlier = [
      { mapping: { teams: [{ sourceTeamKey: 'comets', target: { kind: 'opponent', opponentTeamId: HISTORICAL_ID } }] } },
      { mapping: { teams: [{ sourceTeamKey: 'comets', target: { kind: 'team', teamId: TEAM_ID } }] } },
    ];
    const results = leagueResults(BATCH, earlier);
    results['opponent_teams.select'] = historical(HISTORICAL_ID, 'Old Comets');
    expect(suggestions(await preview(results))[0]).toEqual([
      'Comets',
      { kind: 'opponent', opponentTeamId: HISTORICAL_ID },
      'earlier_import',
    ]);
  });

  it('skips a remembered team that is no longer offered', async () => {
    const gone = '88888888-8888-4888-8888-888888888888';
    const earlier = [{ mapping: { teams: [{ sourceTeamKey: 'comets', target: { kind: 'team', teamId: gone } }] } }];
    expect(suggestions(await preview(leagueResults(BATCH, earlier)))[0]).toEqual([
      'Comets',
      { kind: 'team', teamId: TEAM_ID },
      'same_name',
    ]);
  });

  it('turns a remembered new historical team into the historical team it created', async () => {
    const earlier = [
      { mapping: { teams: [{ sourceTeamKey: 'rockets', target: { kind: 'new_historical', name: 'Rockford Rockets' } }] } },
    ];
    const results = leagueResults(BATCH, earlier);
    results['opponent_teams.select'] = historical(HISTORICAL_ID, 'Rockford Rockets');
    expect(suggestions(await preview(results))[1]).toEqual([
      'Rockets',
      { kind: 'opponent', opponentTeamId: HISTORICAL_ID },
      'earlier_import',
    ]);
  });

  it('ignores saved choices it cannot read and goes on without them', async () => {
    const earlier = [{ mapping: { teams: [{ sourceTeamKey: 'comets', target: { kind: 'team', teamId: 'not-a-uuid' } }] } }, { mapping: null }];
    expect(suggestions(await preview(leagueResults(BATCH, earlier)))[0]).toEqual([
      'Comets',
      { kind: 'team', teamId: TEAM_ID },
      'same_name',
    ]);
  });

  it('offers a clearly similar team as a hint, keeping a new historical team', async () => {
    const results = leagueResults();
    results['league_members.select'] = {
      data: [{ team_id: TEAM_ID, opponent_team_id: null, teams: { id: TEAM_ID, name: 'Valley Comets' }, opponent_teams: null }],
    };
    const result = await preview(results);
    expect(suggestions(result)[0]).toEqual(['Comets', { kind: 'new_historical', name: 'Comets', abbreviation: null }, 'none']);
    expect(result.ok && result.data.sourceTeams[0].similarTeam).toEqual({ id: TEAM_ID, name: 'Valley Comets', kind: 'team' });
  });

  it('gives no similar-team hint when a team has the same name', async () => {
    const result = await preview(leagueResults());
    expect(result.ok && result.data.sourceTeams.map((t) => t.similarTeam)).toEqual([null, null]);
  });

  it('lists opponent-team members as league teams and leaves roster records out', async () => {
    const results = leagueResults();
    results['league_members.select'] = {
      data: [
        { team_id: TEAM_ID, opponent_team_id: null, teams: { id: TEAM_ID, name: 'Comets' }, opponent_teams: null },
        {
          team_id: null,
          opponent_team_id: MEMBER_OPPONENT_ID,
          teams: null,
          opponent_teams: { id: MEMBER_OPPONENT_ID, name: 'Rockets' },
        },
      ],
    };
    results['opponent_teams.select'] = {
      data: [
        { id: MEMBER_OPPONENT_ID, name: 'Rockets', is_historical: false, linked_team_id: null },
        { id: ROSTER_RECORD_ID, name: 'Comets', is_historical: false, linked_team_id: TEAM_ID },
      ],
    };
    expect(suggestions(await preview(results))[1]).toEqual([
      'Rockets',
      { kind: 'opponent', opponentTeamId: MEMBER_OPPONENT_ID },
      'same_name',
    ]);
  });
});

describe('previewImportPlayers', () => {
  const GRACE_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const grace = { id: GRACE_ID, first_name: 'Grace', last_name: 'Hopper', jersey_number: null };
  const teamMapFor = (rockets: Record<string, unknown> = { kind: 'new_historical', name: 'Rockets', abbreviation: null }) => [
    { sourceTeamKey: 'comets', target: { kind: 'team', teamId: TEAM_ID }, confirmed: true },
    { sourceTeamKey: 'rockets', target: rockets, confirmed: true },
  ];
  type Results = Parameters<typeof importDb>[0];
  const run = (results: Results, teamMap: unknown = teamMapFor()) => {
    const fake = importDb(results);
    const promise = previewImportPlayers(fake.db, ACTOR, {
      batchId: BATCH_ID,
      leagueId: LEAGUE_ID,
      ...MAPPED,
      mappings: mappingsFor(),
      seasonContext: SEASON,
      teamMap,
    });
    return { promise, calls: fake.calls };
  };
  const players = async (results: Results, teamMap?: unknown) => {
    const result = await run(results, teamMap).promise;
    if (!result.ok) throw new Error(result.error);
    return result.data.players;
  };
  /** Earlier imports linked Grace to whichever team a read asks about. */
  const withGraceImported = (results: Results): Results => ({
    ...results,
    'historical_player_game_stats.select': { data: [{ player_id: GRACE_ID }] },
    'players.select': { data: [grace] },
  });

  it("offers the team's roster and players earlier imports put on it, and suggests the same name", async () => {
    const [ada] = await players(withGraceImported(leagueResults()));

    expect(ada).toMatchObject({
      externalPlayerId: 'syn:ada lovelace@comets',
      sourceTeam: 'Comets',
      hasBatting: true,
      hasPitching: true,
      options: [
        { playerId: GRACE_ID, label: 'Grace Hopper' },
        { playerId: PLAYER_ID, label: 'Ada Lovelace #5 (roster)' },
      ],
      suggestion: { playerId: PLAYER_ID, reason: 'same_name' },
    });
  });

  it('offers no roster players for a team no longer active in the league, only its earlier-imported ones', async () => {
    const results: Results = {
      ...withGraceImported(leagueResults()),
      'league_members.select': {
        data: [
          { team_id: TEAM_ID, opponent_team_id: null, is_active: false, teams: { id: TEAM_ID, name: 'Comets' }, opponent_teams: null },
        ],
      },
    };
    const [ada] = await players(results);

    // The database accepts a roster player only through an active league team.
    expect(ada.options).toEqual([{ playerId: GRACE_ID, label: 'Grace Hopper' }]);
  });

  it('reads the earlier links for the team the player was put on', async () => {
    const { promise, calls } = run(withGraceImported(leagueResults()));
    await promise;

    const reads = calls.filter((c) => c.table === 'historical_player_game_stats' && 'team_id' in c.filters);
    expect(reads.map((c) => c.filters)).toEqual([{ league_id: LEAGUE_ID, team_id: TEAM_ID }]);
  });

  it('suggests the player an earlier import linked, when that player is offered', async () => {
    const results = {
      ...withGraceImported(leagueResults()),
      'player_external_ids.select': { data: [{ external_id: 'syn:ada lovelace@comets', player_id: GRACE_ID }] },
    };
    const [ada] = await players(results);
    expect(ada.suggestion).toEqual({ playerId: GRACE_ID, reason: 'earlier_import' });
  });

  it('falls back to the same name when the linked player is not offered', async () => {
    const results = {
      ...leagueResults(),
      'player_external_ids.select': { data: [{ external_id: 'syn:ada lovelace@comets', player_id: OTHER_PLAYER_ID }] },
    };
    const [ada] = await players(results);
    expect(ada.suggestion).toEqual({ playerId: PLAYER_ID, reason: 'same_name' });
  });

  it('offers nobody for a new historical team', async () => {
    const [, zed] = await players(leagueResults());
    expect(zed).toMatchObject({ externalPlayerId: 'syn:zed@rockets', options: [], suggestion: null });
  });

  it('offers players earlier imports put on a historical team', async () => {
    const results = {
      ...leagueResults(),
      'opponent_teams.select': { data: [{ id: HISTORICAL_ID, name: 'Old Rockets', is_historical: true, linked_team_id: null }] },
      'historical_player_game_stats.select': (call: FakeCall): FakeResult =>
        call.filters.opponent_team_id === HISTORICAL_ID ? { data: [{ player_id: GRACE_ID }] } : { data: [] },
      'players.select': { data: [grace] },
    };
    const [, zed] = await players(results, teamMapFor({ kind: 'opponent', opponentTeamId: HISTORICAL_ID }));
    expect(zed.options).toEqual([{ playerId: GRACE_ID, label: 'Grace Hopper' }]);
  });

  it("offers a source player on two teams every player of both teams, as one player", async () => {
    // A source PlayerID names one person, traded between the two teams.
    const traded = ['PlayerID,Name,Team,AB,H', '123,"Lovelace, Ada",Comets,10,3', '123,"Lovelace, Ada",Rockets,8,2'].join('\n');
    const results = {
      ...leagueResults(),
      'opponent_teams.select': { data: [{ id: HISTORICAL_ID, name: 'Old Rockets', is_historical: true, linked_team_id: null }] },
      'historical_player_game_stats.select': (call: FakeCall): FakeResult =>
        call.filters.opponent_team_id === HISTORICAL_ID ? { data: [{ player_id: GRACE_ID }] } : { data: [] },
      'players.select': { data: [grace] },
    };
    const input = {
      batchId: BATCH_ID,
      leagueId: LEAGUE_ID,
      includedFiles: ['batting.csv'],
      mappings: { 'batting.csv': { PlayerID: 'externalPlayerId', Name: 'fullName', Team: 'teamName', AB: 'bat_ab', H: 'bat_h' } },
      seasonContext: SEASON,
      teamMap: teamMapFor({ kind: 'opponent', opponentTeamId: HISTORICAL_ID }),
    };

    const result = await previewImportPlayers(importDb(results, {}, traded).db, ACTOR, input);

    expect(result.ok && result.data.players).toEqual([
      expect.objectContaining({
        externalPlayerId: '123',
        sourceTeam: 'Comets, Rockets',
        options: [
          { playerId: GRACE_ID, label: 'Grace Hopper' },
          { playerId: PLAYER_ID, label: 'Ada Lovelace #5 (roster)' },
        ],
        suggestion: { playerId: PLAYER_ID, reason: 'same_name' },
      }),
    ]);

    // Matching him to the second team's player is allowed at commit.
    const commit = await commitHistoricalImport(
      importDb(results, { fn_commit_historical_import: { data: { playerLines: 2, linkedLines: 2, teamLines: 0 } } }, traded).db,
      ACTOR,
      {
        ...input,
        teamMap: input.teamMap,
        reconciliation: [{ action: 'match', externalPlayerId: '123', playerId: GRACE_ID }],
      },
    );
    expect(commit.ok).toBe(true);
  });

  describe('league players', () => {
    const BOB_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
    const GUEST_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
    const ref = (id: string, first: string, last: string, jersey: number | null = null, guest = false) => ({
      id, first_name: first, last_name: last, jersey_number: jersey, is_guest_only: guest,
    });
    const bothHistorical = [
      { sourceTeamKey: 'comets', target: { kind: 'new_historical', name: 'Comets', abbreviation: null }, confirmed: true },
      { sourceTeamKey: 'rockets', target: { kind: 'new_historical', name: 'Rockets', abbreviation: null }, confirmed: true },
    ];
    /** Ada on the Comets' roster, Bob and a guest in league_players, Grace known only through an earlier import. */
    const leagueWide = (overrides: Results = {}): Results => ({
      ...leagueResults(),
      'player_team_memberships.select': {
        data: [{ team_id: TEAM_ID, player_id: PLAYER_ID, players: ref(PLAYER_ID, 'Ada', 'Lovelace', 5) }],
      },
      'league_players.select': {
        data: [
          { player_id: PLAYER_ID, players: ref(PLAYER_ID, 'Ada', 'Lovelace', 5) },
          { player_id: BOB_ID, players: ref(BOB_ID, 'Bob', 'Zane') },
          { player_id: GUEST_ID, players: ref(GUEST_ID, 'Gus', 'Guest', null, true) },
        ],
      },
      // Only the league-wide read (no team filter) finds Grace.
      'historical_player_game_stats.select': (call: FakeCall): FakeResult =>
        'team_id' in call.filters || 'opponent_team_id' in call.filters ? { data: [] } : { data: [{ player_id: GRACE_ID }] },
      'players.select': { data: [ref(GRACE_ID, 'Grace', 'Hopper')] },
      ...overrides,
    });
    const leaguePlayers = async (results: Results, teamMap?: unknown) => {
      const result = await run(results, teamMap).promise;
      if (!result.ok) throw new Error(result.error);
      return result.data;
    };

    it("offers the league's players once each, with where they are now, leaving guest-only players out", async () => {
      const data = await leaguePlayers(leagueWide());
      expect(data.leaguePlayers).toEqual([
        { playerId: GRACE_ID, label: 'Grace Hopper — imported' },
        { playerId: PLAYER_ID, label: 'Ada Lovelace #5 — Comets' },
        { playerId: BOB_ID, label: 'Bob Zane' },
      ]);
    });

    it('suggests the one same-name league player when the team offers nobody', async () => {
      const [ada] = (await leaguePlayers(leagueWide(), bothHistorical)).players;
      expect(ada).toMatchObject({ options: [], suggestion: { playerId: PLAYER_ID, reason: 'same_name_league' } });
    });

    it('reads every page of the league registry and the rosters', async () => {
      const many = (prefix: string) =>
        Array.from({ length: 1001 }, (_, i) => {
          const id = `${prefix}-${String(i).padStart(4, '0')}`;
          return { team_id: TEAM_ID, player_id: id, players: ref(id, 'P', `${prefix}${i}`) };
        });
      // Like the server, a read that asks for no range gets the first 1,000 rows only.
      const capped = (rows: unknown[]) => (call: FakeCall): FakeResult => ({ data: call.range ? rows : rows.slice(0, 1000) });
      const data = await leaguePlayers(
        leagueWide({
          'player_team_memberships.select': capped(many('roster')),
          'league_players.select': capped(many('registry')),
        }),
      );
      const ids = new Set(data.leaguePlayers.map((p) => p.playerId));
      expect(ids.has('roster-1000')).toBe(true);
      expect(ids.has('registry-1000')).toBe(true);
    });

    it("suggests nobody from the league when the team has players of that name it can't tell apart", async () => {
      const twins = [
        { team_id: TEAM_ID, player_id: GRACE_ID, players: ref(GRACE_ID, 'Ada', 'Lovelace', 7) },
        { team_id: TEAM_ID, player_id: OTHER_PLAYER_ID, players: ref(OTHER_PLAYER_ID, 'Ada', 'Lovelace', 8) },
      ];
      const [ada] = (
        await leaguePlayers(
          leagueWide({
            'player_team_memberships.select': { data: twins },
            'league_players.select': { data: [{ player_id: BOB_ID, players: ref(BOB_ID, 'Ada', 'Lovelace') }] },
          }),
        )
      ).players;
      expect(ada.suggestion).toBeNull();
    });

    it('suggests nobody from the league when two players in the files would get the same one', async () => {
      const twoSmiths = ['Name,Team,AB,H', '"Smith, Matt",Comets,10,3', '"Smith, Matt",Rockets,8,2'].join('\n');
      const results = leagueWide({
        'league_players.select': { data: [{ player_id: BOB_ID, players: ref(BOB_ID, 'Matt', 'Smith') }] },
      });
      const result = await previewImportPlayers(importDb(results, {}, twoSmiths).db, ACTOR, {
        batchId: BATCH_ID,
        leagueId: LEAGUE_ID,
        includedFiles: ['batting.csv'],
        mappings: { 'batting.csv': { Name: 'fullName', Team: 'teamName', AB: 'bat_ab', H: 'bat_h' } },
        seasonContext: SEASON,
        teamMap: bothHistorical,
      });
      if (!result.ok) throw new Error(result.error);
      expect(result.data.players.map((p) => p.suggestion)).toEqual([null, null]);
    });

    it("doesn't preselect a league player another row of the import is already matched to", async () => {
      // Ada on the Comets (same name on its roster) and a different Ada on the former Rockets.
      const twoAdas = ['Name,Team,AB,H', '"Lovelace, Ada",Comets,10,3', '"Lovelace, Ada",Rockets,8,2'].join('\n');
      const result = await previewImportPlayers(importDb(leagueWide(), {}, twoAdas).db, ACTOR, {
        batchId: BATCH_ID,
        leagueId: LEAGUE_ID,
        includedFiles: ['batting.csv'],
        mappings: { 'batting.csv': { Name: 'fullName', Team: 'teamName', AB: 'bat_ab', H: 'bat_h' } },
        seasonContext: SEASON,
        teamMap: teamMapFor(),
      });
      if (!result.ok) throw new Error(result.error);
      expect(result.data.players.map((p) => [p.sourceTeam, p.suggestion])).toEqual([
        ['Comets', { playerId: PLAYER_ID, reason: 'same_name' }],
        ['Rockets', null],
      ]);
    });

    it('suggests nobody from the league when two league players share the name, even if a jersey matches', async () => {
      const results = leagueWide({
        'league_players.select': {
          data: [
            { player_id: BOB_ID, players: ref(BOB_ID, 'Ada', 'Lovelace', 5) },
            { player_id: GUEST_ID, players: ref(GUEST_ID, 'Ada', 'Lovelace', 19) },
          ],
        },
        'player_team_memberships.select': { data: [] },
      });
      const data = await leaguePlayers(results, bothHistorical);
      expect(data.players[0].suggestion).toBeNull();
      // Both stay findable in the league search.
      expect(data.leaguePlayers.map((p) => p.playerId)).toEqual(expect.arrayContaining([BOB_ID, GUEST_ID]));
    });

    it("prefers the team's own same-name player to one elsewhere in the league", async () => {
      const [ada] = (await leaguePlayers(leagueWide())).players;
      expect(ada.suggestion).toEqual({ playerId: PLAYER_ID, reason: 'same_name' });
    });

    it('suggests the league player an earlier import linked, outside the team', async () => {
      const results = leagueWide({
        'player_external_ids.select': (call: FakeCall): FakeResult =>
          'external_id' in call.filters
            ? { data: [{ external_id: 'syn:ada lovelace@comets', player_id: BOB_ID }] }
            : { data: [] },
      });
      const [ada] = (await leaguePlayers(results, bothHistorical)).players;
      expect(ada.suggestion).toEqual({ playerId: BOB_ID, reason: 'earlier_import' });
    });

    it('reads the players linked under this import\'s service as league players', async () => {
      const { promise, calls } = run(leagueWide());
      await promise;
      const serviceReads = calls.filter((c) => c.table === 'player_external_ids' && 'service' in c.filters && !('external_id' in c.filters));
      expect(serviceReads.map((c) => c.filters.service)).toEqual([`home_team:${LEAGUE_ID}`]);
    });
  });

  it('refuses a team map pointing at a team the league does not offer', async () => {
    const result = await run(leagueResults(), teamMapFor({ kind: 'opponent', opponentTeamId: ROSTER_RECORD_ID })).promise;
    expect(result).toMatchObject({ ok: false, code: 'invalid' });
  });
});

describe('loadImportPortal team lists', () => {
  it('offers league members, then only real historical teams', async () => {
    const results = leagueResults();
    results['opponent_teams.select'] = {
      data: [
        { id: HISTORICAL_ID, name: 'Old Comets', is_historical: true, linked_team_id: null },
        { id: ROSTER_RECORD_ID, name: 'Comets', is_historical: false, linked_team_id: TEAM_ID },
      ],
    };
    const result = await loadImportPortal(importDb({ ...results, 'import_batches.select': { data: [] } }).db, ACTOR, LEAGUE_ID);
    expect(result.ok && [result.data.teams, result.data.historicalTeams]).toEqual([
      [{ id: TEAM_ID, name: 'Comets', kind: 'team' }],
      [{ id: HISTORICAL_ID, name: 'Old Comets', kind: 'opponent' }],
    ]);
  });
});

describe('commitHistoricalImport', () => {
  const teamMap = [
    { sourceTeamKey: 'comets', target: { kind: 'team' as const, teamId: TEAM_ID }, confirmed: true as const },
    {
      sourceTeamKey: 'rockets',
      target: { kind: 'new_historical' as const, name: 'Rockets', abbreviation: null },
      confirmed: true as const,
    },
  ];
  const commitInput = {
    batchId: BATCH_ID,
    leagueId: LEAGUE_ID,
    ...MAPPED,
    mappings: mappingsFor(),
    teamMap,
    reconciliation: [
      { action: 'match' as const, externalPlayerId: 'syn:ada lovelace@comets', playerId: PLAYER_ID },
      { action: 'history_only' as const, externalPlayerId: 'syn:zed@rockets' },
    ],
    seasonContext: SEASON,
  };

  it("refuses the commit when the league's stat innings changed since the preview", async () => {
    const { db, rpc } = importDb({
      ...leagueResults(),
      'leagues.select': {
        data: {
          id: LEAGUE_ID,
          name: 'Valley MSBL',
          setup_completed_at: '2026-01-01T00:00:00Z',
          scoring_settings: { gameLength: { statInnings: 9 } },
        },
      },
    });

    const result = await commitHistoricalImport(db, ACTOR, { ...commitInput, statInnings: 7 });

    expect(result).toEqual({
      ok: false,
      code: 'conflict',
      error: "The league's stat innings changed since this import was reviewed. Go back and review it again.",
    });
    expect(rpc.mock.calls.some((c) => c[0] === 'fn_commit_historical_import')).toBe(false);
  });

  it('commits when the stat innings the preview used still hold', async () => {
    const { db } = importDb(leagueResults(), {
      fn_create_historical_opponent_team: { data: { id: HISTORICAL_ID } },
      fn_commit_historical_import: { data: { playerLines: 2, linkedLines: 1, teamLines: 0 } },
    });

    const result = await commitHistoricalImport(db, ACTOR, { ...commitInput, statInnings: 7 });

    expect(result.ok).toBe(true);
  });

  it('creates the historical team and commits every line in one database call', async () => {
    const { db, rpcCall, removed } = importDb(leagueResults(), {
      fn_create_historical_opponent_team: { data: { id: HISTORICAL_ID } },
      fn_commit_historical_import: { data: { playerLines: 2, linkedLines: 1, teamLines: 0 } },
    });

    const result = await commitHistoricalImport(db, ACTOR, commitInput);

    expect(result).toEqual({
      ok: true,
      data: { playerLines: 2, matchedPlayers: 1, teamLines: 0, historicalTeamsCreated: 1, playersCreated: 0, games: 0 },
    });
    expect(rpcCall('fn_create_historical_opponent_team')).toEqual({
      p_league_id: LEAGUE_ID,
      p_name: 'Rockets',
      p_abbrev: null,
      p_actor: ACTOR,
    });
    const commit = rpcCall('fn_commit_historical_import') as Record<string, unknown>;
    expect(commit.p_player_rows).toEqual([
      expect.objectContaining({
        externalPlayerId: 'syn:ada lovelace@comets',
        playerId: PLAYER_ID,
        teamId: TEAM_ID,
        opponentTeamId: null,
        sourceTeam: 'Comets',
        gamesPlayed: 17,
        batting: expect.objectContaining({ ab: 45, h: 20 }),
        pitching: expect.objectContaining({ g: 3, w: 1, l: 2, ipOuts: 19, h: 6 }),
      }),
      expect.objectContaining({
        externalPlayerId: 'syn:zed@rockets',
        playerId: null,
        teamId: null,
        opponentTeamId: HISTORICAL_ID,
        sourceTeam: 'Rockets',
      }),
    ]);
    expect(commit.p_team_rows).toEqual([]);
    expect(commit.p_details).toMatchObject({
      categories: ['player_stats'],
      counts: { players_matched: 1, historical_teams_created: 1 },
    });
    expect(removed).toEqual([[`${LEAGUE_ID}/${BATCH_ID}/0-batting.csv`, `${LEAGUE_ID}/${BATCH_ID}/1-pitching.csv`]]);
  });

  it('should rebuild the imported season after a commit', async () => {
    const { db } = importDb(leagueResults(), {
      fn_create_historical_opponent_team: { data: { id: HISTORICAL_ID } },
      fn_commit_historical_import: { data: { playerLines: 2, linkedLines: 1, teamLines: 0 } },
    });
    await commitHistoricalImport(db, ACTOR, commitInput);
    expect(rebuildImportedSeasonSnapshot).toHaveBeenCalledWith(db, LEAGUE_ID, 'Summer 2009');
  });

  it('should still succeed when the rebuild fails', async () => {
    (rebuildImportedSeasonSnapshot as jest.Mock).mockRejectedValueOnce(new Error('snapshot down'));
    const { db } = importDb(leagueResults(), {
      fn_create_historical_opponent_team: { data: { id: HISTORICAL_ID } },
      fn_commit_historical_import: { data: { playerLines: 2, linkedLines: 1, teamLines: 0 } },
    });
    const result = await commitHistoricalImport(db, ACTOR, commitInput);
    expect(result.ok).toBe(true);
    expect(reportError).toHaveBeenCalledWith('league.snapshot', expect.objectContaining({ message: 'snapshot down' }), {
      details: { leagueId: LEAGUE_ID, season: 'Summer 2009', batchId: BATCH_ID },
    });
  });

  it('creates a new historical team rather than reuse a roster record of the same name', async () => {
    const results = leagueResults();
    results['opponent_teams.select'] = {
      data: [{ id: ROSTER_RECORD_ID, name: 'Rockets', is_historical: false, linked_team_id: TEAM_ID }],
    };
    const { db, rpcCall } = importDb(results, {
      fn_create_historical_opponent_team: { data: { id: HISTORICAL_ID } },
      fn_commit_historical_import: { data: { playerLines: 2, linkedLines: 1, teamLines: 0 } },
    });

    const result = await commitHistoricalImport(db, ACTOR, commitInput);

    expect(result.ok).toBe(true);
    expect(rpcCall('fn_create_historical_opponent_team')).toMatchObject({ p_name: 'Rockets' });
  });

  it('refuses a roster record as a destination', async () => {
    const results = leagueResults();
    results['opponent_teams.select'] = {
      data: [{ id: ROSTER_RECORD_ID, name: 'Comets', is_historical: false, linked_team_id: TEAM_ID }],
    };
    const { db, rpcCall } = importDb(results);
    const input = {
      ...commitInput,
      teamMap: [{ ...teamMap[0], target: { kind: 'opponent' as const, opponentTeamId: ROSTER_RECORD_ID } }, teamMap[1]],
    };

    expect(await commitHistoricalImport(db, ACTOR, input)).toMatchObject({ ok: false, code: 'invalid' });
    expect(rpcCall('fn_commit_historical_import')).toBeUndefined();
  });

  it('refuses a team the admin has not confirmed, writing nothing', async () => {
    const { db, rpc } = importDb(leagueResults());
    const unconfirmed = [teamMap[0], { ...teamMap[1], confirmed: false }];

    const result = await commitHistoricalImport(db, ACTOR, { ...commitInput, teamMap: unconfirmed });

    expect(result).toEqual({ ok: false, code: 'invalid', error: 'Confirm every team before importing.' });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('refuses an import with no season name', async () => {
    const { db, rpc } = importDb(leagueResults());
    const result = await commitHistoricalImport(db, ACTOR, {
      ...commitInput,
      seasonContext: { seasonYear: 2009, seasonLabel: '  ' },
    });
    expect(result).toMatchObject({ ok: false, code: 'invalid' });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('refuses a team the admin has not placed, writing nothing', async () => {
    const { db, rpc } = importDb(leagueResults());

    const result = await commitHistoricalImport(db, ACTOR, { ...commitInput, teamMap: [teamMap[0]] });

    expect(result).toEqual({ ok: false, code: 'invalid', error: 'Choose where Rockets goes.' });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("accepts a match to a league player outside the player's team, such as one now on a current roster", async () => {
    const { db, rpcCall } = importDb(leagueResults(), {
      fn_create_historical_opponent_team: { data: { id: HISTORICAL_ID } },
      fn_commit_historical_import: { data: { playerLines: 2, linkedLines: 1, teamLines: 0 } },
    });

    // Zed's team (a new historical team) offers nobody of its own; Ada is on the Comets' roster.
    const result = await commitHistoricalImport(db, ACTOR, {
      ...commitInput,
      reconciliation: [{ action: 'match', externalPlayerId: 'syn:zed@rockets', playerId: PLAYER_ID }],
    });

    expect(result).toMatchObject({ ok: true });
    const rows = rpcCall('fn_commit_historical_import')?.p_player_rows as { externalPlayerId: string; playerId: string | null }[];
    expect(rows.find((r) => r.externalPlayerId === 'syn:zed@rockets')?.playerId).toBe(PLAYER_ID);
  });

  it("refuses a match to a player who isn't in the league, writing nothing", async () => {
    const { db, rpc } = importDb(leagueResults());

    const result = await commitHistoricalImport(db, ACTOR, {
      ...commitInput,
      reconciliation: [{ action: 'match', externalPlayerId: 'syn:zed@rockets', playerId: OTHER_PLAYER_ID }],
    });

    expect(result).toMatchObject({ ok: false, code: 'invalid', error: "A matched player isn't in this league." });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('creates new players in the database call and reports how many', async () => {
    const { db, rpcCall } = importDb(leagueResults(), {
      fn_create_historical_opponent_team: { data: { id: HISTORICAL_ID } },
      fn_commit_historical_import: { data: { playerLines: 2, linkedLines: 1, teamLines: 0, playersCreated: 1 } },
    });

    const result = await commitHistoricalImport(db, ACTOR, {
      ...commitInput,
      reconciliation: [commitInput.reconciliation[0], { action: 'create', externalPlayerId: 'syn:zed@rockets' }],
    });

    expect(result).toMatchObject({ ok: true, data: { playersCreated: 1 } });
    const rows = (rpcCall('fn_commit_historical_import') as { p_player_rows: Record<string, unknown>[] }).p_player_rows;
    expect(rows.find((r) => r.externalPlayerId === 'syn:zed@rockets')).toMatchObject({
      newPlayer: true,
      // A one-word name is a last name to the parser.
      firstName: '',
      lastName: 'Zed',
      playerId: null,
    });
    expect(rows.find((r) => r.externalPlayerId === 'syn:ada lovelace@comets')).toMatchObject({
      playerId: PLAYER_ID,
    });
    expect(rows.find((r) => r.externalPlayerId === 'syn:ada lovelace@comets')).not.toHaveProperty('newPlayer');
  });

  it('points a retry to the history when the first try completed the batch before the retry read it', async () => {
    const { db, rpc } = importDb(leagueResults({ ...BATCH, status: 'completed' }));
    await expect(commitHistoricalImport(db, ACTOR, commitInput)).resolves.toEqual({
      ok: false,
      code: 'conflict',
      error: 'This import already went through. Check Import history before importing again.',
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('asks for a new import when the batch was undone', async () => {
    const { db } = importDb(leagueResults({ ...BATCH, status: 'rolled_back' }));
    await expect(commitHistoricalImport(db, ACTOR, commitInput)).resolves.toEqual({
      ok: false,
      code: 'conflict',
      error: 'This import was undone or can no longer be committed. Start a new one.',
    });
  });

  it('answers conflict when another commit completed the batch first, and leaves it alone', async () => {
    const { db, calls, removed } = importDb(leagueResults(), {
      fn_create_historical_opponent_team: { data: { id: HISTORICAL_ID } },
      fn_commit_historical_import: { error: { message: 'BATCH_NOT_COMMITTABLE:completed' } },
    });

    await expect(commitHistoricalImport(db, ACTOR, commitInput)).resolves.toMatchObject({ ok: false, code: 'conflict' });
    const note = calls.find((c) => c.table === 'import_batches' && c.op === 'update');
    expect(note?.filters).toMatchObject({ id: BATCH_ID, status: ['previewed', 'failed'] });
    expect(removed).toEqual([]);
  });

  it('asks for a new upload when the files expired after they were read, and keeps the expiry note', async () => {
    const { db, calls, removed } = importDb(leagueResults(), {
      fn_create_historical_opponent_team: { data: { id: HISTORICAL_ID } },
      fn_commit_historical_import: { error: { message: 'BATCH_UPLOAD_EXPIRED' } },
    });

    await expect(commitHistoricalImport(db, ACTOR, commitInput)).resolves.toEqual({
      ok: false,
      code: 'conflict',
      error: "This import's files are gone. Upload them again.",
    });
    expect(calls.find((c) => c.table === 'import_batches' && c.op === 'update')).toBeUndefined();
    expect(removed).toEqual([]);
  });

  const LOST_REPLY = {
    fn_create_historical_opponent_team: { data: { id: HISTORICAL_ID } },
    fn_commit_historical_import: { error: { message: 'Failed to fetch' } },
  };
  const UNKNOWN_OUTCOME = {
    ok: false,
    code: 'conflict',
    error: 'This import may have gone through even though the reply was lost. Check Import history before importing again.',
  };

  it('points to the history when an unexplained error leaves the batch completed', async () => {
    // The failure note's status filter matches nothing: the commit went through.
    const { db, calls, removed } = importDb({ ...leagueResults(), 'import_batches.update': { data: [] } }, LOST_REPLY);

    await expect(commitHistoricalImport(db, ACTOR, commitInput)).resolves.toEqual(UNKNOWN_OUTCOME);
    expect(calls.find((c) => c.table === 'import_batches' && c.op === 'update')?.filters).toMatchObject({
      id: BATCH_ID,
      status: ['previewed', 'failed'],
    });
    expect(removed).toEqual([]);
  });

  it('treats the outcome as unknown when the batch cannot be checked', async () => {
    const { db, removed } = importDb(
      { ...leagueResults(), 'import_batches.update': { error: { message: 'connection reset' } } },
      LOST_REPLY,
    );

    await expect(commitHistoricalImport(db, ACTOR, commitInput)).resolves.toEqual(UNKNOWN_OUTCOME);
    expect(removed).toEqual([]);
  });

  it('asks for a retry only once the batch is marked failed, which waits out a commit still running', async () => {
    // The note matched the open batch, so no commit completed it.
    const { db } = importDb({ ...leagueResults(), 'import_batches.update': { data: [{ id: BATCH_ID }] } }, LOST_REPLY);

    await expect(commitHistoricalImport(db, ACTOR, commitInput)).resolves.toMatchObject({ ok: false, code: 'failed' });
  });

  it('points a retry of an import that went through to the history, not to a new import', async () => {
    const { db } = importDb(leagueResults(), {
      fn_create_historical_opponent_team: { data: { id: HISTORICAL_ID } },
      fn_commit_historical_import: { error: { message: 'BATCH_NOT_COMMITTABLE:completed' } },
    });

    await expect(commitHistoricalImport(db, ACTOR, commitInput)).resolves.toEqual({
      ok: false,
      code: 'conflict',
      error: 'This import already went through. Check Import history before importing again.',
    });
  });

  it("maps the database's refusals to messages and notes the failure on the batch", async () => {
    const { db, calls } = importDb(leagueResults(), {
      fn_create_historical_opponent_team: { data: { id: HISTORICAL_ID } },
      fn_commit_historical_import: { error: { message: 'TEAM_NOT_IN_LEAGUE:abc' } },
    });
    await expect(commitHistoricalImport(db, ACTOR, commitInput)).resolves.toEqual({
      ok: false,
      code: 'invalid',
      error: "A chosen team isn't in this league.",
    });
    expect(calls.find((c) => c.table === 'import_batches' && c.op === 'update')?.payload).toEqual({
      status: 'failed',
      error_log: [{ message: 'TEAM_NOT_IN_LEAGUE:abc' }],
    });
  });
});

describe('game scores imports', () => {
  const SCORES_PATH = `${LEAGUE_ID}/${BATCH_ID}/2-scores.csv`;
  const SCORES = [
    'game_id,date,time,location,round,team,opponent,home_away,result,runs,hits,errors',
    '1,2009-06-01,19:00,Storey Park,Regular Season,Rockets,Comets,away,L,3,7,1',
    '1,2009-06-01,19:00,Storey Park,Regular Season,Comets,Rockets,home,W,5,9,0',
    '2,2009-08-12,19:00,Storey Park,Playoffs,Comets,Rockets,away,FW,,,',
    '2,2009-08-12,19:00,Storey Park,Playoffs,Rockets,Comets,home,FL,,,',
  ].join('\n');
  const SCORES_BATCH = {
    ...BATCH,
    storage_path: JSON.stringify([
      { path: `${LEAGUE_ID}/${BATCH_ID}/0-batting.csv`, name: 'batting.csv' },
      { path: `${LEAGUE_ID}/${BATCH_ID}/1-pitching.csv`, name: 'pitching.csv' },
      { path: SCORES_PATH, name: 'scores.csv' },
    ]),
  };
  const SCORES_MAPPING = {
    game_id: 'externalGameId', date: 'gameDate', time: 'gameTime', location: 'location', round: 'round',
    team: 'teamName', opponent: 'opponentLabel', home_away: 'homeAway', result: 'result', runs: 'runs',
    hits: 'hits', errors: 'errors',
  };
  const scoresOnly = { includedFiles: ['scores.csv'], mappings: { 'scores.csv': SCORES_MAPPING } };
  const teamMap = [
    { sourceTeamKey: 'comets', target: { kind: 'team' as const, teamId: TEAM_ID }, confirmed: true as const },
    {
      sourceTeamKey: 'rockets',
      target: { kind: 'opponent' as const, opponentTeamId: HISTORICAL_ID },
      confirmed: true as const,
    },
  ];
  function scoresDb(results: Record<string, FakeResult | ((call: FakeCall) => FakeResult)> = {}, rpcResults = {}) {
    return importDb(
      {
        ...leagueResults(SCORES_BATCH),
        'opponent_teams.select': {
          data: [{ id: HISTORICAL_ID, name: 'Rockets', is_historical: true, linked_team_id: null }],
        } as FakeResult,
        ...results,
      },
      rpcResults,
      BATTING,
      { [SCORES_PATH]: SCORES },
    );
  }
  const commitInput = {
    batchId: BATCH_ID,
    leagueId: LEAGUE_ID,
    ...scoresOnly,
    teamMap,
    reconciliation: [],
    seasonContext: SEASON,
  };

  it('returns game counts in the preview', async () => {
    const { db } = scoresDb();
    const result = await previewHistoricalImport(db, ACTOR, {
      batchId: BATCH_ID,
      leagueId: LEAGUE_ID,
      ...scoresOnly,
      seasonContext: SEASON,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.gameCounts).toEqual({ regularSeason: 1, playoffs: 1, forfeits: 1, notPlayed: 0, leftOut: 0 });
    expect(result.data.sourceTeams.map((t) => [t.name, t.games])).toEqual([
      ['Comets', 2],
      ['Rockets', 2],
    ]);
  });

  it('counts earlier imported games as already imported', async () => {
    const { db, calls } = scoresDb({
      'import_batches.select': (call: FakeCall): FakeResult =>
        call.filters.status === 'completed' ? { data: [EARLIER_SAME_SEASON] } : { data: SCORES_BATCH },
      'historical_player_game_stats.select': { data: [], count: 5 },
      'historical_team_game_stats.select': { count: 0 },
      'historical_games.select': { count: 40 },
    });
    const result = await previewHistoricalImport(db, ACTOR, {
      batchId: BATCH_ID,
      leagueId: LEAGUE_ID,
      ...scoresOnly,
      seasonContext: SEASON,
    });
    // Only earlier games count: player lines of the season are a different kind.
    expect(result.ok && result.data.alreadyImportedLines).toBe(40);
    expect(calls.find((c) => c.table === 'historical_games')?.filters).toEqual({
      league_id: LEAGUE_ID,
      batch_id: ['earlier-summer'],
    });
  });

  it('sends one game row per game with both teams resolved', async () => {
    const { db, rpcCall } = scoresDb({}, { fn_commit_historical_import: { data: { playerLines: 0, teamLines: 0, games: 2 } } });

    const result = await commitHistoricalImport(db, ACTOR, commitInput);

    expect(result).toEqual({
      ok: true,
      data: { playerLines: 0, matchedPlayers: 0, teamLines: 0, historicalTeamsCreated: 0, playersCreated: 0, games: 2 },
    });
    const commit = rpcCall('fn_commit_historical_import') as Record<string, unknown>;
    expect(commit.p_game_rows).toEqual([
      {
        externalGameId: 'scores.csv#1',
        seasonYear: 2009,
        seasonLabel: 'Summer 2009',
        gameDate: '2009-06-01',
        gameTime: '19:00',
        location: 'Storey Park',
        round: 'Regular Season',
        isPlayoff: false,
        isForfeit: false,
        outcome: 'home',
        homeTeamId: TEAM_ID,
        homeOpponentTeamId: null,
        homeSourceLabel: 'Comets',
        homeRuns: 5,
        homeHits: 9,
        homeErrors: 0,
        awayTeamId: null,
        awayOpponentTeamId: HISTORICAL_ID,
        awaySourceLabel: 'Rockets',
        awayRuns: 3,
        awayHits: 7,
        awayErrors: 1,
      },
      expect.objectContaining({
        externalGameId: 'scores.csv#2',
        isPlayoff: true,
        isForfeit: true,
        outcome: 'away',
        homeOpponentTeamId: HISTORICAL_ID,
        awayTeamId: TEAM_ID,
        homeRuns: null,
        awayRuns: null,
      }),
    ]);
    expect(commit.p_details).toMatchObject({ categories: ['game_scores'] });
  });

  it('commits a scores-only import', async () => {
    const { db, rpc } = scoresDb({}, { fn_commit_historical_import: { data: { playerLines: 0, teamLines: 0, games: 2 } } });
    const result = await commitHistoricalImport(db, ACTOR, commitInput);
    expect(result.ok).toBe(true);
    expect(rpc.mock.calls.some((c) => c[0] === 'fn_commit_historical_import')).toBe(true);
  });

  it('refuses a game whose two teams were put on the same team', async () => {
    const { db, rpc } = scoresDb();
    const sameTeam = teamMap.map((entry) => ({
      ...entry,
      target: { kind: 'team' as const, teamId: TEAM_ID },
    }));

    const result = await commitHistoricalImport(db, ACTOR, { ...commitInput, teamMap: sameTeam });

    expect(result).toEqual({
      ok: false,
      code: 'invalid',
      error: 'Rockets and Comets were put on the same team. Choose different teams for them.',
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('refuses two teams sent to one new historical team when they play each other', async () => {
    const { db, rpc } = scoresDb();
    const oneNew = teamMap.map((entry) => ({
      ...entry,
      target: { kind: 'new_historical' as const, name: 'Old Timers', abbreviation: null },
    }));

    const result = await commitHistoricalImport(db, ACTOR, { ...commitInput, teamMap: oneNew });

    expect(result).toEqual({
      ok: false,
      code: 'invalid',
      error: 'Rockets and Comets were put on the same team. Choose different teams for them.',
    });
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe('rollbackHistoricalImport', () => {
  it('undoes a completed import', async () => {
    const { db, rpcCall } = importDb(leagueResults({ ...BATCH, status: 'completed' }));
    await expect(rollbackHistoricalImport(db, ACTOR, { batchId: BATCH_ID, leagueId: LEAGUE_ID })).resolves.toEqual({
      ok: true,
      data: null,
    });
    expect(rpcCall('fn_rollback_import_batch')).toEqual({ p_batch_id: BATCH_ID, p_actor: ACTOR });
  });

  it('should rebuild the season after an undo', async () => {
    const { db } = importDb(leagueResults({ ...BATCH, status: 'completed', mapping: { season: SEASON } }));
    await rollbackHistoricalImport(db, ACTOR, { batchId: BATCH_ID, leagueId: LEAGUE_ID });
    expect(rebuildImportedSeasonSnapshot).toHaveBeenCalledWith(db, LEAGUE_ID, 'Summer 2009');
  });

  it('should rebuild the season after an undo of an import committed before seasons were saved on it', async () => {
    const { db } = importDb({
      ...leagueResults({ ...BATCH, status: 'completed', mapping: {} }),
      // Read before the undo deletes the rows.
      'historical_player_game_stats.select': { data: [{ season_year: 2009, season_label: 'Summer' }] },
    });
    await rollbackHistoricalImport(db, ACTOR, { batchId: BATCH_ID, leagueId: LEAGUE_ID });
    expect(rebuildImportedSeasonSnapshot).toHaveBeenCalledWith(db, LEAGUE_ID, 'Summer 2009');
  });

  it('refuses an import that is not completed', async () => {
    const { db, rpc } = importDb(leagueResults());
    await expect(rollbackHistoricalImport(db, ACTOR, { batchId: BATCH_ID, leagueId: LEAGUE_ID })).resolves.toMatchObject({
      ok: false,
      code: 'conflict',
    });
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe('a league that has not finished setup', () => {
  const unready = { data: { id: LEAGUE_ID, name: 'Valley MSBL', setup_completed_at: null } };

  it('takes no upload, storing nothing', async () => {
    const { db, uploads, calls } = importDb({ ...accessResults('platform'), 'leagues.select': unready });

    const result = await analyzeHistoricalImport(db, ACTOR, {
      leagueId: LEAGUE_ID,
      sourcePlatform: 'home_team',
      files: [{ name: 'batting.csv', bytes: BATTING }],
    });

    expect(result).toEqual({
      ok: false,
      code: 'conflict',
      error: 'Finish setting up this league before importing its history.',
    });
    expect(uploads).toEqual([]);
    expect(calls.some((c) => c.table === 'import_batches')).toBe(false);
  });

  it('refuses preview and commit', async () => {
    const { db, rpc } = importDb({ ...leagueResults(), 'leagues.select': unready });
    const base = { batchId: BATCH_ID, leagueId: LEAGUE_ID, ...MAPPED, mappings: mappingsFor(), seasonContext: SEASON };

    await expect(previewHistoricalImport(db, ACTOR, base)).resolves.toMatchObject({ ok: false, code: 'conflict' });
    await expect(
      commitHistoricalImport(db, ACTOR, { ...base, teamMap: [], reconciliation: [] }),
    ).resolves.toMatchObject({ ok: false, code: 'conflict' });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("maps the database's refusal to the same message", async () => {
    const { db } = importDb(leagueResults(), {
      fn_create_historical_opponent_team: { error: { message: 'LEAGUE_NOT_SET_UP' } },
    });
    await expect(
      commitHistoricalImport(db, ACTOR, {
        batchId: BATCH_ID,
        leagueId: LEAGUE_ID,
        ...MAPPED,
        mappings: mappingsFor(),
        teamMap: [
          { sourceTeamKey: 'comets', target: { kind: 'team', teamId: TEAM_ID }, confirmed: true },
          {
            sourceTeamKey: 'rockets',
            target: { kind: 'new_historical', name: 'Rockets', abbreviation: null },
            confirmed: true,
          },
        ],
        reconciliation: [],
        seasonContext: SEASON,
      }),
    ).resolves.toEqual({
      ok: false,
      code: 'conflict',
      error: 'Finish setting up this league before importing its history.',
    });
  });

  it('still lets a completed import be undone', async () => {
    const { db, rpcCall } = importDb({
      ...leagueResults({ ...BATCH, status: 'completed' }),
      'leagues.select': unready,
    });
    await expect(rollbackHistoricalImport(db, ACTOR, { batchId: BATCH_ID, leagueId: LEAGUE_ID })).resolves.toEqual({
      ok: true,
      data: null,
    });
    expect(rpcCall('fn_rollback_import_batch')).toBeDefined();
  });
});

describe('listImportLeagues', () => {
  const leagueRows = [
    { id: LEAGUE_ID, name: 'Valley MSBL', setup_completed_at: '2026-01-01T00:00:00Z' },
    { id: 'other-league', name: 'New League', setup_completed_at: null },
  ];

  it('gives a platform admin every league, marking those not set up', async () => {
    const { db, calls } = importDb({
      'user_profiles.select': { data: { is_platform_admin: true } },
      'leagues.select': { data: leagueRows },
    });
    await expect(listImportLeagues(db, ACTOR)).resolves.toEqual({
      ok: true,
      data: [
        { id: LEAGUE_ID, name: 'Valley MSBL', setupComplete: true },
        { id: 'other-league', name: 'New League', setupComplete: false },
      ],
    });
    expect(calls.some((c) => c.table === 'league_staff')).toBe(false);
  });

  it('gives a league admin only the leagues they hold an admin seat in', async () => {
    const { db, calls } = importDb({
      'user_profiles.select': { data: { is_platform_admin: false } },
      'league_staff.select': { data: [{ league_id: LEAGUE_ID }] },
      'leagues.select': { data: [leagueRows[0]] },
    });
    await expect(listImportLeagues(db, ACTOR)).resolves.toMatchObject({ ok: true, data: [{ id: LEAGUE_ID }] });
    expect(calls.find((c) => c.table === 'league_staff')?.filters).toEqual({
      user_id: ACTOR,
      is_active: true,
      role: 'league_admin',
    });
    expect(calls.find((c) => c.table === 'leagues')?.filters).toEqual({ id: [LEAGUE_ID] });
  });

  it('keeps a platform admin to their seat leagues when asked, for the league admin route', async () => {
    const { db, calls } = importDb({
      'user_profiles.select': { data: { is_platform_admin: true } },
      'league_staff.select': { data: [{ league_id: LEAGUE_ID }] },
      'leagues.select': { data: [leagueRows[0]] },
    });
    await expect(listImportLeagues(db, ACTOR, { seatsOnly: true })).resolves.toMatchObject({
      ok: true,
      data: [{ id: LEAGUE_ID }],
    });
    expect(calls.find((c) => c.table === 'leagues')?.filters).toEqual({ id: [LEAGUE_ID] });
  });

  it('reads every league page by page', async () => {
    const many = Array.from({ length: 503 }, (_, i) => ({
      id: `league-${String(i).padStart(4, '0')}`,
      name: `League ${i}`,
      setup_completed_at: null,
    }));
    const { db, calls } = importDb({
      'user_profiles.select': { data: { is_platform_admin: true } },
      'leagues.select': { data: many },
    });
    const result = await listImportLeagues(db, ACTOR);
    expect(result.ok && result.data).toHaveLength(503);
    expect(calls.filter((c) => c.table === 'leagues').map((c) => c.range)).toEqual([
      [0, 499],
      [500, 999],
    ]);
  });

  it('gives someone with no admin seat no leagues', async () => {
    const { db } = importDb({
      'user_profiles.select': { data: { is_platform_admin: false } },
      'league_staff.select': { data: [] },
    });
    await expect(listImportLeagues(db, ACTOR)).resolves.toEqual({ ok: true, data: [] });
  });
});

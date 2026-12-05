import type { SupabaseClient } from '@supabase/supabase-js';
import { fakeDb, type FakeCall, type FakeResult } from '../../__tests__/fake-db';
import { authorizeImportActor } from '../authorize';
import {
  analyzeHistoricalImport,
  commitHistoricalImport,
  listImportLeagues,
  loadImportPortal,
  previewHistoricalImport,
  rollbackHistoricalImport,
} from '../historical-import';

jest.mock('@/lib/errors/report-error', () => ({ reportError: jest.fn() }));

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
) {
  const { db, calls } = fakeDb(results);
  const files: Record<string, string> = {
    [`${LEAGUE_ID}/${BATCH_ID}/0-batting.csv`]: BATTING,
    [`${LEAGUE_ID}/${BATCH_ID}/1-pitching.csv`]: PITCHING,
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
    'league_players.select': {
      data: [{ player_id: PLAYER_ID, players: { id: PLAYER_ID, first_name: 'Ada', last_name: 'Lovelace', jersey_number: 5, date_of_birth: null } }],
    },
    'player_external_ids.select': { data: [] },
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
  it('suggests the league team of the same name, a new historical team otherwise, and player matches', async () => {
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
    expect(result.data.players).toEqual([
      expect.objectContaining({
        externalPlayerId: 'syn:ada lovelace@comets',
        hasBatting: true,
        hasPitching: true,
        suggestion: expect.objectContaining({ playerId: PLAYER_ID, classification: 'auto' }),
      }),
      expect.objectContaining({ externalPlayerId: 'syn:zed@rockets', suggestion: null }),
    ]);
    expect(result.data.issues.filter((i) => i.severity === 'warning')).toEqual([]);
  });

  it('counts the player and team stat lines earlier imports put in this league for the same season', async () => {
    const { db, calls } = importDb({
      ...leagueResults(),
      'historical_player_game_stats.select': { count: 77 },
      'historical_team_game_stats.select': { count: 6 },
    });

    const result = await previewHistoricalImport(db, ACTOR, {
      batchId: BATCH_ID,
      leagueId: LEAGUE_ID,
      ...MAPPED,
      mappings: mappingsFor(),
      seasonContext: SEASON,
    });

    expect(result.ok && result.data.alreadyImportedLines).toBe(83);
    for (const table of ['historical_player_game_stats', 'historical_team_game_stats']) {
      expect(calls.find((c) => c.table === table)?.filters).toEqual({
        league_id: LEAGUE_ID,
        season_year: 2009,
        season_label: 'Summer 2009',
        'batch_id!=': BATCH_ID,
      });
    }
  });

  function withLeaguePlayers(players: { id: string; dob: string | null }[]) {
    return {
      ...leagueResults(),
      'league_players.select': {
        data: players.map((p) => ({
          player_id: p.id,
          players: { id: p.id, first_name: 'Ada', last_name: 'Lovelace', jersey_number: 5, date_of_birth: p.dob },
        })),
      },
    };
  }

  it('offers every league player who fits equally well, told apart by birth date, and matches none by default', async () => {
    const { db } = importDb(
      withLeaguePlayers([
        { id: PLAYER_ID, dob: '1990-04-02' },
        { id: OTHER_PLAYER_ID, dob: '1992-11-30' },
      ]),
    );

    const result = await previewHistoricalImport(db, ACTOR, {
      batchId: BATCH_ID,
      leagueId: LEAGUE_ID,
      ...MAPPED,
      mappings: mappingsFor(),
      seasonContext: SEASON,
    });

    expect(result.ok && result.data.players[0].suggestion).toEqual({
      playerId: PLAYER_ID,
      playerName: 'Ada Lovelace #5, born 1990-04-02',
      reasons: expect.arrayContaining(['another league player matches as well']),
      classification: 'suggest',
      alternatives: [{ playerId: OTHER_PLAYER_ID, playerName: 'Ada Lovelace #5, born 1992-11-30' }],
    });
  });

  it('offers no match when the equally good league players cannot be told apart', async () => {
    const { db } = importDb(
      withLeaguePlayers([
        { id: PLAYER_ID, dob: null },
        { id: OTHER_PLAYER_ID, dob: null },
      ]),
    );

    const result = await previewHistoricalImport(db, ACTOR, {
      batchId: BATCH_ID,
      leagueId: LEAGUE_ID,
      ...MAPPED,
      mappings: mappingsFor(),
      seasonContext: SEASON,
    });

    expect(result.ok && result.data.players[0].suggestion).toBeNull();
  });

  it('reads the league players page by page and matches a player from a later page', async () => {
    const others = Array.from({ length: 502 }, (_, i) => ({
      player_id: `p-${i}`,
      players: { id: `p-${i}`, first_name: 'Someone', last_name: `Else${i}`, jersey_number: null, date_of_birth: null },
    }));
    const ada = {
      player_id: PLAYER_ID,
      players: { id: PLAYER_ID, first_name: 'Ada', last_name: 'Lovelace', jersey_number: 5, date_of_birth: null },
    };
    const { db, calls } = importDb({
      ...leagueResults(),
      'league_players.select': { data: [...others, ada] },
    });

    const result = await previewHistoricalImport(db, ACTOR, {
      batchId: BATCH_ID,
      leagueId: LEAGUE_ID,
      ...MAPPED,
      mappings: mappingsFor(),
      seasonContext: SEASON,
    });

    expect(calls.filter((c) => c.table === 'league_players').map((c) => c.range)).toEqual([
      [0, 499],
      [500, 999],
    ]);
    expect(result.ok && result.data.players[0].suggestion).toMatchObject({ playerId: PLAYER_ID, classification: 'auto' });
  });

  it('treats a player an earlier import matched as a sure match', async () => {
    const { db } = importDb({
      ...leagueResults(),
      'player_external_ids.select': { data: [{ external_id: 'syn:zed@rockets', player_id: PLAYER_ID }] },
    });

    const result = await previewHistoricalImport(db, ACTOR, {
      batchId: BATCH_ID,
      leagueId: LEAGUE_ID,
      ...MAPPED,
      mappings: mappingsFor(),
      seasonContext: SEASON,
    });

    expect(result.ok && result.data.players.find((p) => p.externalPlayerId === 'syn:zed@rockets')?.suggestion).toEqual({
      playerId: PLAYER_ID,
      playerName: 'Ada Lovelace',
      reasons: ['matched in an earlier import'],
      classification: 'auto',
      alternatives: [],
    });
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

  it('suggests one clearly similar team', async () => {
    const results = leagueResults();
    results['league_members.select'] = {
      data: [{ team_id: TEAM_ID, opponent_team_id: null, teams: { id: TEAM_ID, name: 'Valley Comets' }, opponent_teams: null }],
    };
    expect(suggestions(await preview(results))[0]).toEqual(['Comets', { kind: 'team', teamId: TEAM_ID }, 'similar_name']);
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

  it('creates the historical team and commits every line in one database call', async () => {
    const { db, rpcCall, removed } = importDb(leagueResults(), {
      fn_create_historical_opponent_team: { data: { id: HISTORICAL_ID } },
      fn_commit_historical_import: { data: { playerLines: 2, linkedLines: 1, teamLines: 0 } },
    });

    const result = await commitHistoricalImport(db, ACTOR, commitInput);

    expect(result).toEqual({
      ok: true,
      data: { playerLines: 2, matchedPlayers: 1, teamLines: 0, historicalTeamsCreated: 1 },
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

  it("refuses a match to a player who isn't in the league before writing anything", async () => {
    const { db, rpc } = importDb(leagueResults());

    const result = await commitHistoricalImport(db, ACTOR, {
      ...commitInput,
      reconciliation: [{ action: 'match', externalPlayerId: 'syn:zed@rockets', playerId: OTHER_PLAYER_ID }],
    });

    expect(result).toMatchObject({ ok: false, code: 'invalid' });
    expect(rpc).not.toHaveBeenCalled();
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

describe('rollbackHistoricalImport', () => {
  it('undoes a completed import', async () => {
    const { db, rpcCall } = importDb(leagueResults({ ...BATCH, status: 'completed' }));
    await expect(rollbackHistoricalImport(db, ACTOR, { batchId: BATCH_ID, leagueId: LEAGUE_ID })).resolves.toEqual({
      ok: true,
      data: null,
    });
    expect(rpcCall('fn_rollback_import_batch')).toEqual({ p_batch_id: BATCH_ID, p_actor: ACTOR });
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

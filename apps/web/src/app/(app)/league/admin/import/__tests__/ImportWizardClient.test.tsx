/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type {
  AnalyzeResult,
  ImportLeagueOption,
  ImportPlayerPreview,
  PreviewResult,
} from '@/lib/services/historical-import/historical-import';
import { ImportWizardClient } from '../ImportWizardClient';
import { analyzeImportAction, commitImportAction, previewImportAction, previewImportPlayersAction } from '../actions';

jest.mock('../actions', () => ({
  analyzeImportAction: jest.fn(),
  previewImportAction: jest.fn(),
  previewImportPlayersAction: jest.fn(),
  commitImportAction: jest.fn(),
  rollbackImportAction: jest.fn(),
}));

const push = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh: jest.fn() }) }));
jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}));

const LEAGUE_ID = '22222222-2222-4222-8222-222222222222';
const TEAM_ID = '44444444-4444-4444-8444-444444444444';
const HISTORICAL_ID = '55555555-5555-4555-8555-555555555555';
const PLAYER_ID = '66666666-6666-4666-8666-666666666666';
const GRACE_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const BOB_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

const leaguePlayers = [
  { playerId: GRACE_ID, label: 'Grace Hopper — Comets' },
  { playerId: PLAYER_ID, label: 'Ada Lovelace #5 — Comets' },
  { playerId: BOB_ID, label: 'Bob Zane — imported' },
];

const leagues: ImportLeagueOption[] = [
  { id: LEAGUE_ID, name: 'Valley MSBL', setupComplete: true },
  { id: 'unready', name: 'New League', setupComplete: false },
];

const analysis: AnalyzeResult = {
  batchId: '33333333-3333-4333-8333-333333333333',
  files: [
    {
      fileName: 'MSBL_Summer_2009_Batting_Stats.csv',
      category: 'player_stats',
      statKind: 'batting',
      rowCount: 2,
      columns: ['Name', 'Team', 'AB', 'H'],
      proposedMapping: { Name: 'fullName', Team: 'teamName', AB: 'bat_ab', H: 'bat_h' },
      sampleRows: [{ Name: 'Lovelace, Ada', Team: 'Comets', AB: '45', H: '20' }],
    },
  ],
  skippedFiles: [],
  fieldOptions: {
    rosters: [],
    player_stats: ['fullName', 'teamName', 'bat_ab', 'bat_h'],
    team_stats: [],
    game_scores: [],
  },
  seasonGuess: { seasonYear: 2009, seasonLabel: 'Summer 2009' },
};

function preview(alreadyImportedLines = 0, ambiguousGames = 0): PreviewResult {
  return {
    alreadyImportedLines,
    ambiguousGames,
    statInnings: 9,
    sourceTeams: [
      {
        key: 'comets',
        name: 'Comets',
        players: 1,
        teamRows: 0,
        games: 0,
        marked: false,
        suggestion: { kind: 'team', teamId: TEAM_ID },
        suggestionReason: 'same_name',
        similarTeam: null,
      },
      {
        key: 'rockets',
        name: 'Rockets',
        players: 1,
        teamRows: 0,
        games: 0,
        marked: true,
        suggestion: { kind: 'new_historical', name: 'Rockets', abbreviation: null },
        suggestionReason: 'none',
        similarTeam: null,
      },
    ],
    issues: [],
    totals: {
      players: 1,
      batters: 1,
      pitchers: 0,
      batting: { ab: 45, h: 20, r: null, hr: null, bb: null, so: null },
      pitching: { outs: null, h: null, r: null, hr: null, bb: null, so: null, w: null, l: null },
    },
    balanceWarnings: [],
    teamLineCount: 0,
    gameCounts: { regularSeason: 0, playoffs: 0, forfeits: 0, notPlayed: 0, leftOut: 0 },
  };
}

function playersPreview(): ImportPlayerPreview[] {
  return [
    {
      externalPlayerId: 'syn:ada lovelace@comets',
      playerName: 'Ada Lovelace',
      jerseyNumber: 5,
      sourceTeam: 'Comets',
      hasBatting: true,
      hasPitching: false,
      options: [
        { playerId: PLAYER_ID, label: 'Ada Lovelace #5 (roster)' },
        { playerId: GRACE_ID, label: 'Grace Hopper' },
      ],
      suggestion: { playerId: PLAYER_ID, reason: 'same_name' },
    },
    {
      externalPlayerId: 'syn:zed@rockets',
      playerName: 'Zed',
      jerseyNumber: null,
      sourceTeam: 'Rockets',
      hasBatting: true,
      hasPitching: false,
      options: [],
      suggestion: null,
    },
  ];
}

function renderWizard(overrides: Partial<React.ComponentProps<typeof ImportWizardClient>> = {}) {
  return render(
    <ImportWizardClient
      leagueId={LEAGUE_ID}
      leagueName="Valley MSBL"
      leagues={leagues}
      basePath="/admin/imports"
      teams={[{ id: TEAM_ID, name: 'Comets', kind: 'team' }]}
      historicalTeams={[]}
      batches={[]}
      setupComplete
      backHref="/admin"
      backLabel="Admin"
      {...overrides}
    />,
  );
}

function chooseFiles(name = 'MSBL_Summer_2009_Batting_Stats.csv') {
  const file = new File(['Name,Team,AB,H\n'], name, { type: 'text/csv' });
  fireEvent.change(screen.getByLabelText('Files'), { target: { files: [file] } });
}

/** Upload, map and preview, landing on the Teams step. */
async function reachTeams(
  previewResult = preview(),
  overrides: Partial<React.ComponentProps<typeof ImportWizardClient>> = {},
) {
  jest.mocked(analyzeImportAction).mockResolvedValue({ ok: true, data: analysis });
  jest.mocked(previewImportAction).mockResolvedValue({ ok: true, data: previewResult });
  jest.mocked(previewImportPlayersAction).mockResolvedValue({ ok: true, data: { players: playersPreview(), leaguePlayers } });
  renderWizard(overrides);
  chooseFiles();
  fireEvent.click(screen.getByRole('button', { name: 'Read files' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Continue' }));
  await screen.findByText('Confirm the teams (2)');
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('ImportWizardClient league and season', () => {
  it('asks for the league first and opens the one chosen', () => {
    renderWizard({ leagueId: null, leagueName: null, setupComplete: false });

    const select = screen.getByLabelText('Which league is this history for?') as HTMLSelectElement;
    expect(within(select).getByText('Choose a league…')).toBeTruthy();
    expect((within(select).getByText('New League (not set up yet)') as HTMLOptionElement).disabled).toBe(true);
    expect((screen.getByLabelText('Files') as HTMLInputElement).disabled).toBe(true);

    fireEvent.change(select, { target: { value: LEAGUE_ID } });
    expect(push).toHaveBeenCalledWith(`/admin/imports?leagueId=${LEAGUE_ID}`);
  });

  it('explains why leagues that have not finished setup cannot be chosen', () => {
    renderWizard({ leagueId: null, leagueName: null, setupComplete: false });

    expect(screen.getByText(/Leagues marked “not set up yet” can’t take history/)).toBeTruthy();
  });

  it('says nothing about setup when every league has finished it', () => {
    renderWizard({ leagues: [leagues[0]!] });

    expect(screen.queryByText(/can’t take history/)).toBeNull();
  });

  it('fills the season from the file names and requires both year and name', async () => {
    renderWizard();
    chooseFiles();
    expect((screen.getByLabelText('Year') as HTMLInputElement).value).toBe('2009');
    expect((screen.getByLabelText('Season name') as HTMLInputElement).value).toBe('Summer 2009');

    fireEvent.change(screen.getByLabelText('Season name'), { target: { value: ' ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Read files' }));

    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      'Enter the season year (for example 2009) and the season name (for example Summer 2009).',
    );
    expect(analyzeImportAction).not.toHaveBeenCalled();
  });

  it('follows new files with its guess, but keeps what the admin typed', () => {
    renderWizard();
    chooseFiles();
    chooseFiles('MSBL_Summer_2010_Batting_Stats.csv');
    expect((screen.getByLabelText('Year') as HTMLInputElement).value).toBe('2010');
    expect((screen.getByLabelText('Season name') as HTMLInputElement).value).toBe('Summer 2010');

    fireEvent.change(screen.getByLabelText('Season name'), { target: { value: 'Summer league' } });
    chooseFiles('MSBL_Fall_2011_Batting_Stats.csv');
    expect((screen.getByLabelText('Year') as HTMLInputElement).value).toBe('2011');
    expect((screen.getByLabelText('Season name') as HTMLInputElement).value).toBe('Summer league');
  });

  it('shows the league and season on every later step', async () => {
    await reachTeams();
    expect(screen.getByText('League:').parentElement?.textContent).toBe('League: Valley MSBL');
    expect(screen.getByText('Season:').parentElement?.textContent).toBe('Season: Summer 2009 (2009)');
  });
});

describe('ImportWizardClient players', () => {
  async function reachPlayers() {
    await reachTeams();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm all' }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    return (await screen.findByLabelText('What to do with Ada Lovelace')) as HTMLSelectElement;
  }

  it('builds the players from the confirmed teams', async () => {
    await reachPlayers();
    expect(jest.mocked(previewImportPlayersAction).mock.calls[0][0]).toMatchObject({
      leagueId: LEAGUE_ID,
      seasonContext: { seasonYear: 2009, seasonLabel: 'Summer 2009' },
      teamMap: [
        { sourceTeamKey: 'comets', target: { kind: 'team', teamId: TEAM_ID }, confirmed: true },
        { sourceTeamKey: 'rockets', target: { kind: 'new_historical', name: 'Rockets', abbreviation: null }, confirmed: true },
      ],
    });
  });

  it("offers the team's players and (new), defaulting to the suggestion", async () => {
    const ada = await reachPlayers();
    expect(Array.from(ada.options).map((o) => o.textContent)).toEqual([
      'Match Ada Lovelace #5 (roster)',
      'Match Grace Hopper',
      'Find another player in the league…',
      '(new)',
    ]);
    expect(ada.value).toBe(PLAYER_ID);
    expect(screen.getByText('Same name, check it')).toBeTruthy();

    const zed = screen.getByLabelText('What to do with Zed') as HTMLSelectElement;
    expect(Array.from(zed.options).map((o) => o.textContent)).toEqual(['Find another player in the league…', '(new)']);
    expect(zed.value).toBe('new');
  });

  it('preselects a suggested player from elsewhere in the league and says why', async () => {
    const players = playersPreview();
    players[1] = { ...players[1], suggestion: { playerId: BOB_ID, reason: 'same_name_league' } };
    await reachTeams();
    jest.mocked(previewImportPlayersAction).mockResolvedValue({ ok: true, data: { players, leaguePlayers } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm all' }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    const zed = (await screen.findByLabelText('What to do with Zed')) as HTMLSelectElement;
    expect(zed.value).toBe(BOB_ID);
    expect(Array.from(zed.options).map((o) => o.textContent)).toEqual([
      'Match Bob Zane — imported',
      'Find another player in the league…',
      '(new)',
    ]);
    expect(screen.getByText('Same name elsewhere in the league, check it')).toBeTruthy();
  });

  it('searches the league for a player outside the team and sends that match on import', async () => {
    jest.mocked(commitImportAction).mockResolvedValue({
      ok: true,
      data: { playerLines: 2, matchedPlayers: 2, teamLines: 0, historicalTeamsCreated: 1, playersCreated: 0, games: 0 },
    });
    await reachPlayers();
    const zed = screen.getByLabelText('What to do with Zed') as HTMLSelectElement;
    fireEvent.change(zed, { target: { value: '__league_search__' } });
    expect(zed.value).toBe('new');

    fireEvent.change(screen.getByLabelText('Search the league for Zed'), { target: { value: 'grace' } });
    fireEvent.click(screen.getByRole('button', { name: 'Grace Hopper — Comets' }));
    expect(zed.value).toBe(GRACE_ID);
    expect(screen.queryByLabelText('Search the league for Zed')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Review' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Import' }));
    await waitFor(() => expect(commitImportAction).toHaveBeenCalled());
    expect(jest.mocked(commitImportAction).mock.calls[0][0].reconciliation).toEqual([
      { action: 'match', externalPlayerId: 'syn:ada lovelace@comets', playerId: PLAYER_ID },
      { action: 'match', externalPlayerId: 'syn:zed@rockets', playerId: GRACE_ID },
    ]);
  });

  it("lists a league player who is already one of the team's players only once", async () => {
    const ada = await reachPlayers();
    fireEvent.change(ada, { target: { value: '__league_search__' } });
    fireEvent.change(screen.getByLabelText('Search the league for Ada Lovelace'), { target: { value: 'hopper' } });
    fireEvent.click(screen.getByRole('button', { name: 'Grace Hopper — Comets' }));

    expect(ada.value).toBe(GRACE_ID);
    expect(Array.from(ada.options).filter((o) => o.value === GRACE_ID)).toHaveLength(1);
  });

  it('says when no league player matches the search', async () => {
    await reachPlayers();
    fireEvent.change(screen.getByLabelText('What to do with Zed'), { target: { value: '__league_search__' } });
    fireEvent.change(screen.getByLabelText('Search the league for Zed'), { target: { value: 'nobody' } });
    expect(screen.getByText('No players in the league match.')).toBeTruthy();
  });

  it('sends matches and new players on import, and says how many were created', async () => {
    jest.mocked(commitImportAction).mockResolvedValue({
      ok: true,
      data: { playerLines: 2, matchedPlayers: 1, teamLines: 0, historicalTeamsCreated: 1, playersCreated: 1, games: 0 },
    });
    const ada = await reachPlayers();
    fireEvent.change(ada, { target: { value: GRACE_ID } });
    expect(screen.queryByText('Same name, check it')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Review' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Import' }));

    await waitFor(() => expect(commitImportAction).toHaveBeenCalled());
    expect(jest.mocked(commitImportAction).mock.calls[0][0].reconciliation).toEqual([
      { action: 'match', externalPlayerId: 'syn:ada lovelace@comets', playerId: GRACE_ID },
      { action: 'create', externalPlayerId: 'syn:zed@rockets' },
    ]);
    expect(await screen.findByText('1 new players created')).toBeTruthy();
  });

  it('locks the teams while their players load', async () => {
    await reachTeams();
    let finish: (value: Awaited<ReturnType<typeof previewImportPlayersAction>>) => void = () => undefined;
    jest.mocked(previewImportPlayersAction).mockReturnValue(new Promise((resolve) => (finish = resolve)));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm all' }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    expect((screen.getByLabelText('Rockets') as HTMLSelectElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Continue' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Back' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getAllByLabelText('Confirmed')[0] as HTMLInputElement).disabled).toBe(true);

    finish({ ok: true, data: { players: playersPreview(), leaguePlayers } });
    expect(await screen.findByLabelText('What to do with Ada Lovelace')).toBeTruthy();
  });

  it('keeps the player choices when the admin goes back and changes no team', async () => {
    const ada = await reachPlayers();
    fireEvent.change(ada, { target: { value: 'new' } });
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Continue' }));

    const again = (await screen.findByLabelText('What to do with Ada Lovelace')) as HTMLSelectElement;
    expect(again.value).toBe('new');
    expect(previewImportPlayersAction).toHaveBeenCalledTimes(1);
  });

  it('rebuilds the players after going back and changing a team', async () => {
    const ada = await reachPlayers();
    fireEvent.change(ada, { target: { value: 'new' } });
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    fireEvent.change(await screen.findByLabelText('Rockets'), { target: { value: `team:${TEAM_ID}` } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm all' }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    const again = (await screen.findByLabelText('What to do with Ada Lovelace')) as HTMLSelectElement;
    expect(previewImportPlayersAction).toHaveBeenCalledTimes(2);
    expect(again.value).toBe(PLAYER_ID);
  });
});

describe('ImportWizardClient team confirmation', () => {
  it('marks which teams are already in the league and which are new', async () => {
    await reachTeams();
    expect(screen.getByText('Already in this league')).toBeTruthy();
    expect(screen.getByText('New team, will be created')).toBeTruthy();
  });

  it('holds Continue until every team is confirmed', async () => {
    await reachTeams();
    const next = screen.getByRole('button', { name: 'Continue' }) as HTMLButtonElement;
    expect(next.disabled).toBe(true);
    expect(screen.getByText('0 of 2 confirmed')).toBeTruthy();

    fireEvent.click(screen.getAllByLabelText('Confirmed')[0]);
    expect(next.disabled).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Confirm all' }));
    expect(screen.getByText('2 of 2 confirmed')).toBeTruthy();
    expect(next.disabled).toBe(false);
  });

  it('asks again after a team is changed', async () => {
    await reachTeams();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm all' }));
    fireEvent.change(screen.getByLabelText('Rockets'), { target: { value: `team:${TEAM_ID}` } });
    expect(screen.getByText('1 of 2 confirmed')).toBeTruthy();
  });

  it('warns when a new team is named like a team already in the league, and swaps to it', async () => {
    await reachTeams();
    fireEvent.change(screen.getByLabelText('Name for the new historical team for Rockets'), {
      target: { value: 'COMETS' },
    });
    expect(screen.getByText(/is already in this league\./)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Use it instead' }));
    expect(screen.getAllByText('Already in this league')).toHaveLength(2);
  });

  it('says why each team was suggested, until the admin changes it', async () => {
    const p = preview();
    p.sourceTeams[0] = { ...p.sourceTeams[0], suggestionReason: 'earlier_import' };
    await reachTeams(p);
    expect(screen.getByText('Matched by an earlier import')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Comets'), { target: { value: 'new' } });
    expect(screen.queryByText('Matched by an earlier import')).toBeNull();
  });

  it('offers a similar team as a hint on a new historical team, and puts the team there on Use it', async () => {
    const p = preview();
    p.sourceTeams[1] = { ...p.sourceTeams[1], similarTeam: { id: HISTORICAL_ID, name: 'Rockford Rockets', kind: 'opponent' } };
    await reachTeams(p, { historicalTeams: [{ id: HISTORICAL_ID, name: 'Rockford Rockets', kind: 'opponent' }] });
    expect(screen.getByText(/Similar to the historical team/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Use it' }));
    expect((screen.getByLabelText('Rockets') as HTMLSelectElement).value).toBe(`opponent:${HISTORICAL_ID}`);
    expect(screen.queryByText(/Similar to the historical team/)).toBeNull();
  });

  it('names a similar league team as in this league, and drops the hint once a team is chosen', async () => {
    const p = preview();
    p.sourceTeams[1] = { ...p.sourceTeams[1], similarTeam: { id: TEAM_ID, name: 'Comets', kind: 'team' } };
    await reachTeams(p);
    expect(screen.getByText(/in this league\. Is it the same team\?/)).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Rockets'), { target: { value: `team:${TEAM_ID}` } });
    expect(screen.queryByText(/Is it the same team\?/)).toBeNull();
  });

  it('lists the new historical team option right after the teams in this league', async () => {
    await reachTeams(preview(), { historicalTeams: [{ id: HISTORICAL_ID, name: 'Old Comets', kind: 'opponent' }] });
    const select = screen.getByLabelText('Comets');
    const labels = Array.from(select.children).map((c) =>
      c.tagName === 'OPTGROUP' ? (c as HTMLOptGroupElement).label : c.textContent,
    );
    expect(labels).toEqual([
      'Teams in this league',
      'New historical team (no longer in the league)…',
      'Historical teams (no longer in the league)',
    ]);
  });

  it('offers a league-owned opponent team as a team in this league', async () => {
    const member = '99999999-9999-4999-8999-999999999999';
    await reachTeams(preview(), {
      teams: [
        { id: TEAM_ID, name: 'Comets', kind: 'team' },
        { id: member, name: 'Rockets', kind: 'opponent' },
      ],
      historicalTeams: [{ id: HISTORICAL_ID, name: 'Old Comets', kind: 'opponent' }],
    });

    fireEvent.change(screen.getByLabelText('Rockets'), { target: { value: `opponent:${member}` } });
    expect(screen.getAllByText('Already in this league')).toHaveLength(2);
    expect(document.querySelector('optgroup[label="Historical teams (no longer in the league)"]')).toBeTruthy();
    expect(screen.getAllByRole('option', { name: 'New historical team (no longer in the league)…' })).toHaveLength(2);
  });

  it('warns on the review about games with no game id that an earlier import already has', async () => {
    await reachTeams(preview(12, 2));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm all' }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Review' }));

    expect(
      await screen.findByText(/2 games in these files have no game id and match the date and opponent of a game an earlier import of Summer 2009 \(2009\) already has/),
    ).toBeTruthy();
  });

  it('commits the confirmed teams with the league and season, and shows them on the review', async () => {
    jest.mocked(commitImportAction).mockResolvedValue({
      ok: true,
      data: { playerLines: 1, matchedPlayers: 0, teamLines: 0, historicalTeamsCreated: 1, playersCreated: 0, games: 0 },
    });
    await reachTeams(preview(12));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm all' }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Review' }));

    expect(await screen.findByText(/already has 12 imported stat lines for Summer 2009 \(2009\)/)).toBeTruthy();
    const teamRows = screen.getAllByRole('listitem').map((li) => li.textContent);
    expect(teamRows).toContain('Comets → CometsAlready in this league');
    expect(teamRows).toContain('Rockets → RocketsNew team, will be created');

    fireEvent.click(screen.getByRole('button', { name: 'Import' }));
    await waitFor(() => expect(commitImportAction).toHaveBeenCalled());
    expect(jest.mocked(commitImportAction).mock.calls[0][0]).toMatchObject({
      leagueId: LEAGUE_ID,
      statInnings: 9,
      seasonContext: { seasonYear: 2009, seasonLabel: 'Summer 2009' },
      teamMap: [
        { sourceTeamKey: 'comets', target: { kind: 'team', teamId: TEAM_ID }, confirmed: true },
        {
          sourceTeamKey: 'rockets',
          target: { kind: 'new_historical', name: 'Rockets', abbreviation: null },
          confirmed: true,
        },
      ],
    });
  });
});

describe('ImportWizardClient game scores', () => {
  const scoresAnalysis: AnalyzeResult = {
    ...analysis,
    files: [
      {
        fileName: 'msbl_summer_2009_scores.csv',
        category: 'game_scores',
        statKind: null,
        rowCount: 14,
        columns: ['game_id', 'team', 'opponent', 'home_away', 'runs'],
        proposedMapping: {
          game_id: 'externalGameId',
          team: 'teamName',
          opponent: 'opponentLabel',
          home_away: 'homeAway',
          runs: 'runs',
        },
        sampleRows: [{ game_id: '1', team: 'Athletics', opponent: 'Isotopes', home_away: 'away', runs: '9' }],
      },
    ],
    fieldOptions: { ...analysis.fieldOptions, game_scores: ['externalGameId', 'teamName', 'opponentLabel', 'homeAway', 'runs'] },
  };

  function scoresPreview(): PreviewResult {
    const base = preview();
    return {
      ...base,
      sourceTeams: base.sourceTeams.map((t) => ({ ...t, players: 0, games: 3 })),
      totals: { ...base.totals, players: 0, batters: 0 },
      gameCounts: { regularSeason: 38, playoffs: 7, forfeits: 2, notPlayed: 3, leftOut: 1 },
    };
  }

  async function reachScoresTeams() {
    jest.mocked(analyzeImportAction).mockResolvedValue({ ok: true, data: scoresAnalysis });
    jest.mocked(previewImportAction).mockResolvedValue({ ok: true, data: scoresPreview() });
    renderWizard();
    chooseFiles('msbl_summer_2009_scores.csv');
    fireEvent.click(screen.getByRole('button', { name: 'Read files' }));
    expect(await screen.findByText(/Game scores/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByText('Confirm the teams (2)');
  }

  it('labels a scores file Game scores', async () => {
    jest.mocked(analyzeImportAction).mockResolvedValue({ ok: true, data: scoresAnalysis });
    renderWizard();
    chooseFiles('msbl_summer_2009_scores.csv');
    fireEvent.click(screen.getByRole('button', { name: 'Read files' }));
    expect(await screen.findByText(/Game scores/)).toBeTruthy();
    expect(screen.getAllByRole('option', { name: 'Home/away' }).length).toBeGreaterThan(0);
  });

  it("shows a source team's games on the Teams step", async () => {
    await reachScoresTeams();
    expect(screen.getAllByText(/^3 games/)).toHaveLength(2);
  });

  it('goes from Teams straight to Review when the import has no players', async () => {
    await reachScoresTeams();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm all' }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('button', { name: 'Import' })).toBeTruthy();
    expect(previewImportPlayersAction).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(await screen.findByText('Confirm the teams (2)')).toBeTruthy();
  });

  it('shows game counts in review', async () => {
    await reachScoresTeams();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm all' }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByRole('button', { name: 'Import' });
    const fact = (label: string) => screen.getByText(label, { selector: 'dt' }).nextElementSibling?.textContent;
    expect(fact('Games')).toBe('45 (38 regular season, 7 playoffs)');
    expect(fact('Forfeits')).toBe('2');
    expect(fact('Not played')).toBe('3');
    expect(fact('Left out')).toBe('1');
    expect(screen.queryByText('Players', { selector: 'dt' })).toBeNull();
  });

  it('reports imported games when done', async () => {
    jest.mocked(commitImportAction).mockResolvedValue({
      ok: true,
      data: { playerLines: 0, matchedPlayers: 0, teamLines: 0, historicalTeamsCreated: 0, playersCreated: 0, games: 7 },
    });
    await reachScoresTeams();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm all' }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Import' }));
    expect(await screen.findByText('7 games imported')).toBeTruthy();
    expect(jest.mocked(commitImportAction).mock.calls[0][0].reconciliation).toEqual([]);
  });

  it('shows the game count of an earlier import', () => {
    renderWizard({
      batches: [
        {
          id: 'b1',
          sourcePlatform: 'home_team',
          fileName: 'scores.csv',
          status: 'completed',
          counts: { player_lines: 0, games: 45 },
          createdAt: '2026-12-01T00:00:00Z',
          committedAt: '2026-12-01T00:00:00Z',
        },
      ],
    });
    expect(screen.getByRole('columnheader', { name: 'Games' })).toBeTruthy();
    expect(screen.getByRole('cell', { name: '45' })).toBeTruthy();
  });
});

describe('ImportWizardClient undo', () => {
  it('asks before removing the stat lines and games an import added', () => {
    const confirm = jest.spyOn(window, 'confirm').mockReturnValue(false);
    renderWizard({
      batches: [
        {
          id: 'batch-1',
          sourcePlatform: 'home_team',
          fileName: 'scores.csv',
          status: 'completed',
          counts: { games: 12 },
          createdAt: '2026-12-01T00:00:00Z',
          committedAt: '2026-12-01T00:00:00Z',
        },
      ],
    });
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(confirm).toHaveBeenCalledWith('Remove every stat line and game this import added? Teams it created stay.');
    confirm.mockRestore();
  });
});


/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { GameChangerPlayerLine, GameChangerPitchingLine } from '@baseball/shared';
import type { GameChangerImportPreview, ImportableGame } from '@/lib/services/games/gamechanger-import';
import { GameChangerImportClient } from '../GameChangerImportClient';

const push = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh: jest.fn() }) }));

let uuidCounter = 0;
Object.defineProperty(globalThis, 'crypto', {
  value: { randomUUID: () => `00000000-0000-4000-8000-${String(++uuidCounter).padStart(12, '0')}` },
  configurable: true,
});

const TEAM_ID = '11111111-1111-4111-8111-111111111111';
const GAME_ID = '22222222-2222-4222-8222-222222222222';
const OTHER_GAME_ID = '33333333-3333-4333-8333-333333333333';

const games: ImportableGame[] = [
  {
    id: GAME_ID,
    scheduledAt: '2026-06-14T18:00:00.000Z',
    timeZone: 'America/Chicago',
    opponentName: 'Bulldogs',
    status: 'scheduled',
    refusal: null,
    imported: false,
  },
  {
    id: OTHER_GAME_ID,
    scheduledAt: '2026-06-20T18:00:00.000Z',
    timeZone: 'America/Chicago',
    opponentName: 'Hornets',
    status: 'completed',
    refusal: "This game has plays scored in DiamondOS, so it can't be imported.",
    imported: false,
  },
];

function pitching(pitches: number): GameChangerPitchingLine {
  return {
    outs: 9, gamesStarted: 1, battersFaced: 15, pitches,
    win: 0, loss: 1, save: 0,
    h: 5, r: 4, er: 3, bb: 2, so: 4, soLooking: 1,
    hbp: 0, hr: 0, wp: 0, bk: 0, sb: 0, cs: 0, pickoffs: 0,
  };
}

function line(n: number, jersey: string, first: string, last: string, pitches = 0): GameChangerPlayerLine {
  return {
    line: n,
    jerseyNumber: jersey,
    firstName: first,
    lastName: last,
    batting: null,
    pitching: pitches > 0 ? pitching(pitches) : null,
    fielding: null,
  };
}

function makePreview(overrides: Partial<GameChangerImportPreview['game']> = {}): GameChangerImportPreview {
  return {
    game: {
      id: GAME_ID,
      scheduledAt: '2026-06-14T18:00:00.000Z',
      timeZone: 'America/Chicago',
      opponentName: 'Bulldogs',
      ourSide: 'away',
      leagueGame: false,
      hasSeason: true,
      updatedAt: '2026-06-14 20:01:02.123456+00',
      imported: false,
      ...overrides,
    },
    parsed: {
      players: [
        line(3, '12', 'Sam', 'Jones', 62),
        line(4, '5', 'Alex', 'Smith'),
        line(5, '7', 'Chris', 'Lee'),
      ],
      team: { runsFor: 8, runsAgainst: 9, hitsFor: 14, hitsAgainst: 16, errors: 3, defensiveOuts: 18 },
      warnings: [],
    },
    roster: [
      { playerId: 'p1', firstName: 'Sam', lastName: 'Jones', jerseyNumber: 12, isActive: true },
      { playerId: 'p2', firstName: 'Alex', lastName: 'Smyth', jerseyNumber: 5, isActive: true },
      { playerId: 'p3', firstName: 'Christopher', lastName: 'Lee', jerseyNumber: 7, isActive: true },
      { playerId: 'p4', firstName: 'Old', lastName: 'Timer', jerseyNumber: 9, isActive: false },
    ],
    suggestions: [
      { line: 3, playerId: 'p1', reason: 'jersey_and_last_name' },
      { line: 4, playerId: null, reason: null },
      { line: 5, playerId: 'p3', reason: 'similar_name' },
    ],
  };
}

const onPreview = jest.fn();
const onCommit = jest.fn();

function setup(initialGameId: string | null = GAME_ID) {
  return render(
    <GameChangerImportClient
      teamId={TEAM_ID}
      teamName="Trash Pandas"
      games={games}
      initialGameId={initialGameId}
      onPreview={onPreview}
      onCommit={onCommit}
    />,
  );
}

async function uploadFile() {
  const input = screen.getByLabelText('GameChanger stats file') as HTMLInputElement;
  fireEvent.change(input, { target: { files: [new File(['csv,text'], 'game.csv', { type: 'text/csv' })] } });
  await screen.findByText('Players');
}

const importButton = () => screen.getByRole('button', { name: /^Import/ }) as HTMLButtonElement;
const matchFor = (label: string) => screen.getByLabelText(`Match for ${label}`) as HTMLSelectElement;

beforeEach(() => {
  jest.clearAllMocks();
  onPreview.mockResolvedValue({ ok: true, data: makePreview() });
  onCommit.mockResolvedValue({ ok: true, data: { gameId: GAME_ID } });
});

describe('GameChangerImportClient', () => {
  it('lists games that cannot be imported, greyed, with the reason', () => {
    setup(null);
    expect(screen.getByText("This game has plays scored in DiamondOS, so it can't be imported.")).toBeTruthy();
    const blocked = screen.getByRole('button', { name: /Hornets/ }) as HTMLButtonElement;
    expect(blocked.disabled).toBe(true);
  });

  it('sends the chosen game and the file to the preview', async () => {
    setup();
    await uploadFile();
    expect(onPreview).toHaveBeenCalledWith({
      teamId: TEAM_ID,
      gameId: GAME_ID,
      fileName: 'game.csv',
      fileText: 'csv,text',
    });
    expect(screen.getByText(/Trash Pandas 8, Bulldogs 9/)).toBeTruthy();
    expect(screen.getByText(/Loss \(you were away\)/)).toBeTruthy();
  });

  it('starts a row with no suggestion undecided and shows the reason of a suggested one', async () => {
    setup();
    await uploadFile();
    expect(matchFor('#5 Alex Smith').value).toBe('');
    expect(matchFor('#12 Sam Jones').value).toBe('p1');
    expect(screen.getByText('Suggested: same number and last name')).toBeTruthy();
    expect(screen.getByText('Suggested: similar name — check it')).toBeTruthy();
  });

  it('labels former players as no longer on the team', async () => {
    setup();
    await uploadFile();
    const options = Array.from(matchFor('#5 Alex Smith').options).map((o) => o.textContent);
    expect(options).toContain('#9 Old Timer (no longer on the team)');
  });

  it('disables Import until every row is decided', async () => {
    setup();
    await uploadFile();
    expect(importButton().disabled).toBe(true);
    fireEvent.change(matchFor('#5 Alex Smith'), { target: { value: 'p2' } });
    expect(importButton().disabled).toBe(false);
  });

  it("refuses two rows matched to the same player", async () => {
    setup();
    await uploadFile();
    fireEvent.change(matchFor('#5 Alex Smith'), { target: { value: 'p1' } });
    expect(screen.getAllByText("Two rows can't be matched to the same player.").length).toBeGreaterThan(0);
    expect(importButton().disabled).toBe(true);
  });

  it('shows the pitch counts that will be saved', async () => {
    setup();
    await uploadFile();
    expect(screen.getByText('Pitch counts that will count toward rest rules')).toBeTruthy();
    expect(screen.getByText(/62 pitches/)).toBeTruthy();
  });

  it('says pitch counts cannot be saved for a game with no season', async () => {
    onPreview.mockResolvedValue({ ok: true, data: makePreview({ hasSeason: false }) });
    setup();
    await uploadFile();
    expect(screen.getByText("This game has no season, so pitch counts can't be saved.")).toBeTruthy();
    expect(screen.queryByText('Pitch counts that will count toward rest rules')).toBeNull();
  });

  it('commits the decisions, a new player with an editable name, and opens the game', async () => {
    setup();
    await uploadFile();
    fireEvent.change(matchFor('#5 Alex Smith'), { target: { value: 'new' } });
    fireEvent.change(screen.getByLabelText('First name for #5 Alex Smith'), { target: { value: 'Alexander' } });
    fireEvent.click(importButton());

    await waitFor(() => expect(push).toHaveBeenCalledWith(`/games/${GAME_ID}`));
    const input = onCommit.mock.calls[0][0];
    expect(input).toMatchObject({
      teamId: TEAM_ID,
      gameId: GAME_ID,
      fileName: 'game.csv',
      fileText: 'csv,text',
      expectedUpdatedAt: '2026-06-14 20:01:02.123456+00',
    });
    expect(input.importId).toMatch(/^00000000-/);
    expect(input.decisions).toEqual([
      { line: 3, kind: 'existing', playerId: 'p1' },
      {
        line: 4,
        kind: 'new',
        newPlayerId: expect.stringMatching(/^00000000-/),
        firstName: 'Alexander',
        lastName: 'Smith',
        jerseyNumber: 5,
      },
      { line: 5, kind: 'existing', playerId: 'p3' },
    ]);
  });

  it('reuses the import and new player ids when the import is retried', async () => {
    onCommit.mockResolvedValueOnce({ ok: false, code: 'failed', error: 'Something went wrong. Please try again.' });
    setup();
    await uploadFile();
    fireEvent.change(matchFor('#5 Alex Smith'), { target: { value: 'new' } });
    fireEvent.click(importButton());
    await screen.findByText('Something went wrong. Please try again.');
    fireEvent.click(importButton());
    await waitFor(() => expect(onCommit).toHaveBeenCalledTimes(2));
    const [first, second] = onCommit.mock.calls.map((call) => call[0]);
    expect(second.importId).toBe(first.importId);
    expect(second.decisions[1].newPlayerId).toBe(first.decisions[1].newPlayerId);
  });

  it('keeps the game while its file is being read, so a preview never lands on another game', async () => {
    let finish: (value: unknown) => void = () => undefined;
    onPreview.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    setup();
    const input = screen.getByLabelText('GameChanger stats file') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(['csv,text'], 'game.csv', { type: 'text/csv' })] } });

    await screen.findByText('Reading the file…');
    const change = screen.getByRole('button', { name: 'Change game' }) as HTMLButtonElement;
    expect(change.disabled).toBe(true);

    finish({ ok: true, data: makePreview() });
    await screen.findByText('Players');
    expect((screen.getByRole('button', { name: 'Change game' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('drops a preview of a game other than the one shown', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    onPreview.mockResolvedValue({ ok: true, data: makePreview({ id: OTHER_GAME_ID }) });
    setup();
    const input = screen.getByLabelText('GameChanger stats file') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(['csv,text'], 'game.csv', { type: 'text/csv' })] } });

    await waitFor(() => expect(screen.queryByText('Reading the file…')).toBeNull());
    expect(onPreview).toHaveBeenCalledWith(expect.objectContaining({ gameId: GAME_ID }));
    expect(screen.queryByText('Players')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Import/ })).toBeNull();
    expect(screen.getByRole('alert').textContent).toBe('Something went wrong. Please try again.');
  });

  it('shows a preview refusal', async () => {
    onPreview.mockResolvedValue({ ok: false, code: 'invalid', error: "This isn't a GameChanger stats export." });
    setup();
    const input = screen.getByLabelText('GameChanger stats file') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(['x'], 'x.csv')] } });
    expect(await screen.findByText("This isn't a GameChanger stats export.")).toBeTruthy();
  });
});

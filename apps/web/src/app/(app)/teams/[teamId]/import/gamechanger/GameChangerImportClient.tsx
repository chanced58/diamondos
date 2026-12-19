'use client';
import type { JSX } from 'react';

import { useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  GAMECHANGER_MAX_FILE_BYTES,
  formatDate,
  type GameChangerCommitInput,
  type GameChangerMatchDecision,
  type GameChangerPlayerLine,
  type GameChangerPreviewInput,
  type RosterMatchCandidate,
  type RosterMatchReason,
} from '@baseball/shared';
import type { GameChangerImportPreview, ImportableGame } from '@/lib/services/games/gamechanger-import';
import type { ServiceResult } from '@/lib/services/result';

/**
 * The GameChanger import (web): pick a game from the schedule, upload its
 * single-game stats export, match every row to a roster player (or add one)
 * and import. The server parses the file again on import; nothing here is
 * trusted beyond the coach's choices.
 */

interface Props {
  teamId: string;
  teamName: string;
  games: ImportableGame[];
  initialGameId: string | null;
  onPreview: (input: GameChangerPreviewInput) => Promise<ServiceResult<GameChangerImportPreview>>;
  onCommit: (input: GameChangerCommitInput) => Promise<ServiceResult<{ gameId: string }>>;
}

/** The match select's value for "Add to roster"; roster ids are UUIDs, so it never collides. */
const NEW_PLAYER = 'new';
const DUPLICATE_MATCH = "Two rows can't be matched to the same player.";

const STATUS_LABELS: Record<string, string> = {
  scheduled: 'Scheduled',
  in_progress: 'In progress',
  completed: 'Final',
  cancelled: 'Cancelled',
  postponed: 'Postponed',
};

const REASON_LABELS: Record<RosterMatchReason, string> = {
  jersey_and_last_name: 'Suggested: same number and last name',
  full_name: 'Suggested: same first and last name',
  similar_name: 'Suggested: similar name — check it',
};

interface NewPlayerFields {
  firstName: string;
  lastName: string;
  jersey: string;
}

/** One preview with the ids the commit sends, made once so a retry reuses them. */
interface LoadedPreview {
  preview: GameChangerImportPreview;
  fileName: string;
  fileText: string;
  importId: string;
  newPlayerIds: Record<number, string>;
}

function readFileText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('read failed'));
    reader.readAsText(file);
  });
}

function rowLabel(row: GameChangerPlayerLine): string {
  const name = `${row.firstName} ${row.lastName}`.trim();
  const jersey = row.jerseyNumber?.trim();
  return jersey ? `#${jersey} ${name}` : name;
}

function candidateLabel(candidate: RosterMatchCandidate): string {
  const name = `${candidate.firstName} ${candidate.lastName}`.trim();
  const base = candidate.jerseyNumber !== null ? `#${candidate.jerseyNumber} ${name}` : name;
  return candidate.isActive ? base : `${base} (no longer on the team)`;
}

function inningsLabel(outs: number): string {
  return `${Math.floor(outs / 3)}.${outs % 3}`;
}

/** A short line of what the row did, so the coach can tell players apart. */
function rowSummary(row: GameChangerPlayerLine): string {
  const parts: string[] = [];
  if (row.batting) parts.push(`${row.batting.h}-for-${row.batting.ab}`);
  if (row.pitching) parts.push(`${inningsLabel(row.pitching.outs)} IP`);
  if (parts.length === 0 && row.fielding) parts.push('Fielding only');
  return parts.join(' · ');
}

function newPlayerFieldsFor(row: GameChangerPlayerLine): NewPlayerFields {
  const jersey = row.jerseyNumber?.trim() ?? '';
  return { firstName: row.firstName, lastName: row.lastName, jersey: /^\d{1,2}$/.test(jersey) ? jersey : '' };
}

/** Why a new player's fields can't be saved, or null. */
function newPlayerError(fields: NewPlayerFields): string | null {
  const first = fields.firstName.trim();
  const last = fields.lastName.trim();
  if (!first || !last) return 'Enter a first and last name.';
  if (first.length > 60 || last.length > 60) return 'Names can be at most 60 characters.';
  const jersey = fields.jersey.trim();
  if (jersey && !/^\d{1,2}$/.test(jersey)) return 'The number must be 0 to 99.';
  return null;
}

function resultLabel(runsFor: number, runsAgainst: number): string {
  if (runsFor > runsAgainst) return 'Win';
  if (runsFor < runsAgainst) return 'Loss';
  return 'Tie';
}

function gameLabel(game: Pick<ImportableGame, 'scheduledAt' | 'timeZone' | 'opponentName'>): string {
  return `${formatDate(game.scheduledAt, game.timeZone)} · ${game.opponentName?.trim() || 'TBD'}`;
}

export function GameChangerImportClient({ teamId, teamName, games, initialGameId, onPreview, onCommit }: Props): JSX.Element {
  const router = useRouter();
  const initialGame = games.find((g) => g.id === initialGameId && g.refusal === null);
  const [gameId, setGameId] = useState<string | null>(initialGame?.id ?? null);
  // The game shown right now, for a preview that resolves after a render: it
  // is installed only if it is of this game.
  const shownGameId = useRef<string | null>(initialGame?.id ?? null);
  const [loaded, setLoaded] = useState<LoadedPreview | null>(null);
  const [choices, setChoices] = useState<Record<number, string>>({});
  const [newFields, setNewFields] = useState<Record<number, NewPlayerFields>>({});
  const [fileError, setFileError] = useState<string | null>(null);
  const [commitError, setCommitError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [importing, setImporting] = useState(false);

  // Games that can take an import first, each group in the server's order (newest first).
  const orderedGames = useMemo(
    () => [...games.filter((g) => g.refusal === null), ...games.filter((g) => g.refusal !== null)],
    [games],
  );
  const selectedGame = games.find((g) => g.id === gameId) ?? null;

  function chooseGame(id: string | null) {
    shownGameId.current = id;
    setGameId(id);
    setLoaded(null);
    setFileError(null);
    setCommitError(null);
  }

  async function handleFile(file: File | undefined) {
    if (!file || !gameId) return;
    setFileError(null);
    setCommitError(null);
    setLoaded(null);
    if (file.size > GAMECHANGER_MAX_FILE_BYTES) {
      setFileError('The file is larger than 1 MB.');
      return;
    }
    setReading(true);
    try {
      const fileText = await readFileText(file);
      const result = await onPreview({ teamId, gameId, fileName: file.name, fileText });
      // Another game is shown now (or the preview is of another game): drop
      // it, so Import can never write into a game the page doesn't show.
      if (shownGameId.current !== gameId) return;
      if (!result.ok) {
        setFileError(result.error);
        return;
      }
      const preview = result.data;
      if (preview.game.id !== gameId) {
        console.error(`[gamechanger-import] preview for game=${preview.game.id} answered a request for game=${gameId}`);
        setFileError('Something went wrong. Please try again.');
        return;
      }
      const newPlayerIds: Record<number, string> = {};
      const startChoices: Record<number, string> = {};
      const startFields: Record<number, NewPlayerFields> = {};
      for (const row of preview.parsed.players) {
        newPlayerIds[row.line] = crypto.randomUUID();
        startFields[row.line] = newPlayerFieldsFor(row);
        startChoices[row.line] = preview.suggestions.find((s) => s.line === row.line)?.playerId ?? '';
      }
      setChoices(startChoices);
      setNewFields(startFields);
      setLoaded({ preview, fileName: file.name, fileText, importId: crypto.randomUUID(), newPlayerIds });
    } catch (err) {
      console.error('[gamechanger-import] reading the file failed:', err);
      setFileError("The file couldn't be read. Try again.");
    } finally {
      setReading(false);
    }
  }

  const duplicateIds = useMemo(() => {
    const counts = new Map<string, number>();
    for (const choice of Object.values(choices)) {
      if (choice && choice !== NEW_PLAYER) counts.set(choice, (counts.get(choice) ?? 0) + 1);
    }
    return new Set([...counts].filter(([, count]) => count > 1).map(([id]) => id));
  }, [choices]);

  const rows = loaded?.preview.parsed.players ?? [];
  const everyRowReady =
    rows.length > 0 &&
    rows.every((row) => {
      const choice = choices[row.line] ?? '';
      if (choice === '') return false;
      if (choice === NEW_PLAYER) return newPlayerError(newFields[row.line]) === null;
      return !duplicateIds.has(choice);
    });

  function decisionsFor(current: LoadedPreview): GameChangerMatchDecision[] {
    return current.preview.parsed.players.map((row) => {
      const choice = choices[row.line];
      if (choice !== NEW_PLAYER) return { line: row.line, kind: 'existing', playerId: choice };
      const fields = newFields[row.line];
      const jersey = fields.jersey.trim();
      return {
        line: row.line,
        kind: 'new',
        newPlayerId: current.newPlayerIds[row.line],
        firstName: fields.firstName.trim(),
        lastName: fields.lastName.trim(),
        jerseyNumber: jersey ? Number(jersey) : null,
      };
    });
  }

  async function handleImport() {
    if (!loaded || !everyRowReady || importing) return;
    setImporting(true);
    setCommitError(null);
    try {
      const result = await onCommit({
        teamId,
        gameId: loaded.preview.game.id,
        fileName: loaded.fileName,
        fileText: loaded.fileText,
        importId: loaded.importId,
        expectedUpdatedAt: loaded.preview.game.updatedAt,
        decisions: decisionsFor(loaded),
      });
      if (!result.ok) {
        setCommitError(result.error);
        setImporting(false);
        return;
      }
      router.push(`/games/${result.data.gameId}`);
    } catch (err) {
      console.error('[gamechanger-import] import failed:', err);
      setCommitError('Something went wrong. Please try again.');
      setImporting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Import a game from GameChanger</h1>
        <p className="text-gray-500 mt-1">{teamName}</p>
      </div>

      {/* ── 1 Game ─────────────────────────────────────────── */}
      <section className="bg-white border border-gray-200 rounded-xl p-5">
        <h2 className="text-sm font-semibold text-gray-700 mb-3">1. Game</h2>
        {selectedGame ? (
          <div className="flex items-center justify-between gap-4">
            <p className="text-sm font-medium text-gray-900">
              {gameLabel(selectedGame)} · {STATUS_LABELS[selectedGame.status] ?? selectedGame.status}
            </p>
            <button
              type="button"
              onClick={() => chooseGame(null)}
              disabled={reading || importing}
              className="shrink-0 text-sm text-brand-700 hover:underline disabled:opacity-60 disabled:cursor-not-allowed disabled:no-underline"
            >
              Change game
            </button>
          </div>
        ) : orderedGames.length === 0 ? (
          <p className="text-sm text-gray-500">This team has no games on its schedule yet.</p>
        ) : (
          <>
            <p className="text-sm text-gray-500 mb-3">Pick the game from your schedule.</p>
            <ul className="space-y-2">
              {orderedGames.map((game) => (
                <li key={game.id}>
                  <button
                    type="button"
                    disabled={game.refusal !== null}
                    onClick={() => chooseGame(game.id)}
                    className="w-full text-left border border-gray-200 rounded-lg px-4 py-3 hover:bg-gray-50 disabled:opacity-60 disabled:cursor-not-allowed disabled:hover:bg-white"
                  >
                    <span className="block text-sm font-medium text-gray-900">
                      {gameLabel(game)} · {STATUS_LABELS[game.status] ?? game.status}
                      {game.imported && (
                        <span className="ml-2 text-xs font-medium px-2 py-0.5 rounded-full bg-gray-100 text-gray-600">
                          Imported
                        </span>
                      )}
                    </span>
                    {game.refusal && <span className="block text-xs text-gray-500 mt-1">{game.refusal}</span>}
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      {/* ── 2 File ─────────────────────────────────────────── */}
      {selectedGame && (
        <section className="bg-white border border-gray-200 rounded-xl p-5">
          <h2 className="text-sm font-semibold text-gray-700 mb-1">2. File</h2>
          <p className="text-sm text-gray-500 mb-3">
            How to export: on GameChanger&apos;s Stats page, pick this game, then Export. Upload that CSV here.
          </p>
          <label htmlFor="gamechanger-file" className="block text-sm font-medium text-gray-700 mb-1">
            GameChanger stats file
          </label>
          <input
            id="gamechanger-file"
            type="file"
            accept=".csv,text/csv"
            disabled={reading || importing}
            onChange={(e) => {
              void handleFile(e.target.files?.[0]);
              e.target.value = '';
            }}
            className="block text-sm text-gray-700"
          />
          {reading && <p className="text-sm text-gray-500 mt-2">Reading the file…</p>}
          {fileError && (
            <p role="alert" className="text-sm text-red-700 mt-2">
              {fileError}
            </p>
          )}
          {loaded && <p className="text-xs text-gray-500 mt-2">{loaded.fileName}</p>}
        </section>
      )}

      {/* ── 3 Review ───────────────────────────────────────── */}
      {selectedGame && loaded && (
        <ReviewSection
          teamName={teamName}
          loaded={loaded}
          choices={choices}
          newFields={newFields}
          duplicateIds={duplicateIds}
          onChoice={(lineNumber, value) => setChoices((current) => ({ ...current, [lineNumber]: value }))}
          onNewField={(lineNumber, fields) => setNewFields((current) => ({ ...current, [lineNumber]: fields }))}
        />
      )}

      {/* ── 4 Import ───────────────────────────────────────── */}
      {selectedGame && loaded && (
        <section className="bg-white border border-gray-200 rounded-xl p-5">
          <h2 className="text-sm font-semibold text-gray-700 mb-3">4. Import</h2>
          {loaded.preview.game.imported && (
            <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mb-3">
              This game already has an import. Importing replaces it.
            </p>
          )}
          {!everyRowReady && (
            <p className="text-sm text-gray-500 mb-3">Match every player above before importing.</p>
          )}
          {commitError && (
            <p role="alert" className="text-sm text-red-700 mb-3">
              {commitError}
            </p>
          )}
          <button
            type="button"
            disabled={!everyRowReady || importing}
            onClick={() => void handleImport()}
            className="bg-brand-700 text-white text-sm font-semibold px-4 py-2 rounded-lg hover:bg-brand-800 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            {importing ? 'Importing…' : 'Import game'}
          </button>
        </section>
      )}
    </div>
  );
}

function ReviewSection({
  teamName,
  loaded,
  choices,
  newFields,
  duplicateIds,
  onChoice,
  onNewField,
}: {
  teamName: string;
  loaded: LoadedPreview;
  choices: Record<number, string>;
  newFields: Record<number, NewPlayerFields>;
  duplicateIds: Set<string>;
  onChoice: (lineNumber: number, value: string) => void;
  onNewField: (lineNumber: number, fields: NewPlayerFields) => void;
}): JSX.Element {
  const { game, parsed, roster, suggestions } = loaded.preview;
  const team = parsed.team;
  const opponent = game.opponentName?.trim() || 'Opponent';
  const rosterOptions = [...roster].sort((a, b) => {
    if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
    return a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName);
  });
  const pitchers = parsed.players.filter((row) => (row.pitching?.pitches ?? 0) > 0);

  return (
    <section className="bg-white border border-gray-200 rounded-xl p-5 space-y-5">
      <div>
        <h2 className="text-sm font-semibold text-gray-700 mb-2">3. Review</h2>
        <p className="text-lg font-semibold text-gray-900">
          {`${teamName} ${team.runsFor}, ${opponent} ${team.runsAgainst} · ${resultLabel(team.runsFor, team.runsAgainst)} (you were ${game.ourSide})`}
        </p>
        <p className="text-sm text-gray-500 mt-1">
          {`Hits ${team.hitsFor}–${team.hitsAgainst} · Errors ${team.errors} · No runs by inning in this file`}
        </p>
      </div>

      {parsed.warnings.length > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-lg px-4 py-3">
          <p className="text-sm font-semibold text-amber-900 mb-1">Check these in the file</p>
          <ul className="list-disc pl-5 space-y-1">
            {parsed.warnings.map((warning) => (
              <li key={warning} className="text-sm text-amber-800">
                {warning}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div>
        <h3 className="text-sm font-semibold text-gray-900 mb-2">Players</h3>
        <ul className="divide-y divide-gray-100 border border-gray-200 rounded-lg">
          {parsed.players.map((row) => {
            const label = rowLabel(row);
            const choice = choices[row.line] ?? '';
            const suggestion = suggestions.find((s) => s.line === row.line);
            const showsSuggestion = suggestion?.playerId && suggestion.reason && choice === suggestion.playerId;
            const isDuplicate = choice !== '' && choice !== NEW_PLAYER && duplicateIds.has(choice);
            const fields = newFields[row.line];
            const fieldsError = choice === NEW_PLAYER && fields ? newPlayerError(fields) : null;
            return (
              <li key={row.line} className="px-4 py-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-gray-900">{label}</p>
                    <p className="text-xs text-gray-500">{rowSummary(row)}</p>
                  </div>
                  <div className="w-full sm:w-72">
                    <select
                      aria-label={`Match for ${label}`}
                      value={choice}
                      onChange={(e) => onChoice(row.line, e.target.value)}
                      className={`w-full text-sm border rounded-lg px-3 py-2 bg-white text-gray-900 ${
                        isDuplicate || choice === '' ? 'border-amber-300' : 'border-gray-300'
                      }`}
                    >
                      <option value="">Choose a player…</option>
                      {rosterOptions.map((candidate) => (
                        <option key={candidate.playerId} value={candidate.playerId}>
                          {candidateLabel(candidate)}
                        </option>
                      ))}
                      <option value={NEW_PLAYER}>Add to roster</option>
                    </select>
                    {showsSuggestion && suggestion?.reason && (
                      <p className="text-xs text-gray-500 mt-1">{REASON_LABELS[suggestion.reason]}</p>
                    )}
                    {isDuplicate && <p className="text-xs text-red-700 mt-1">{DUPLICATE_MATCH}</p>}
                  </div>
                </div>
                {choice === NEW_PLAYER && fields && (
                  <div className="mt-3 grid grid-cols-1 sm:grid-cols-[1fr_1fr_6rem] gap-2">
                    <input
                      aria-label={`First name for ${label}`}
                      value={fields.firstName}
                      maxLength={60}
                      onChange={(e) => onNewField(row.line, { ...fields, firstName: e.target.value })}
                      className="text-sm border border-gray-300 rounded-lg px-3 py-2 bg-white text-gray-900"
                      placeholder="First name"
                    />
                    <input
                      aria-label={`Last name for ${label}`}
                      value={fields.lastName}
                      maxLength={60}
                      onChange={(e) => onNewField(row.line, { ...fields, lastName: e.target.value })}
                      className="text-sm border border-gray-300 rounded-lg px-3 py-2 bg-white text-gray-900"
                      placeholder="Last name"
                    />
                    <input
                      aria-label={`Number for ${label}`}
                      value={fields.jersey}
                      inputMode="numeric"
                      maxLength={2}
                      onChange={(e) => onNewField(row.line, { ...fields, jersey: e.target.value })}
                      className="text-sm border border-gray-300 rounded-lg px-3 py-2 bg-white text-gray-900"
                      placeholder="#"
                    />
                    {fieldsError && <p className="text-xs text-red-700 sm:col-span-3">{fieldsError}</p>}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </div>

      <div>
        {game.hasSeason ? (
          pitchers.length > 0 && (
            <>
              <h3 className="text-sm font-semibold text-gray-900 mb-2">Pitch counts that will count toward rest rules</h3>
              <ul className="space-y-1">
                {pitchers.map((row) => (
                  <li key={row.line} className="text-sm text-gray-700">
                    {`${rowLabel(row)} — ${row.pitching?.pitches ?? 0} pitches`}
                  </li>
                ))}
              </ul>
            </>
          )
        ) : (
          <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
            This game has no season, so pitch counts can&apos;t be saved.
          </p>
        )}
      </div>
    </section>
  );
}

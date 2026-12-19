'use client';

import { useState, type FormEvent, type JSX } from 'react';
import { useFormState, useFormStatus } from 'react-dom';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { formatDate, formatTime, utcToZonedDateTime } from '@baseball/shared';
import type { LeagueGameListItem } from '@/lib/services/league-games/league-games';
import { loadOpponentPitcherOptionsAction, startGameAction } from '@/app/(app)/games/[gameId]/actions';
import { OpponentPitcherFields } from '@/components/game/OpponentPitcherFields';
import type { OpponentPitcherOption } from '@/lib/games/opponent-starting-pitcher';
import { cancelLeagueGameAction, createLeagueGameAction, updateLeagueGameAction } from './actions';

interface FieldOption {
  id: string;
  name: string;
}

interface LeagueGamesClientProps {
  leagueId: string;
  season: string | null;
  seasons: string[];
  fields: FieldOption[];
  isLeagueAdmin: boolean;
  teams: { id: string; name: string }[];
  games: LeagueGameListItem[];
  unmatchedCount: number;
}

const INPUT = 'text-sm rounded-md border border-gray-200 bg-white px-2 py-1';
const BUTTON = 'text-xs font-medium px-2.5 py-1 rounded-md border border-gray-200 bg-white hover:bg-gray-50 disabled:opacity-50';
const PRIMARY = 'text-sm font-medium px-3 py-1.5 rounded-md bg-brand-700 text-white hover:bg-brand-600 disabled:opacity-50';
const LINK = 'text-xs font-medium text-brand-700 hover:underline';

const NO_VENUE = '';
const OTHER_VENUE = '__other__';
const DEFAULT_DURATION_MINUTES = 120;
const SOMETHING_WRONG = 'Something went wrong. Please try again.';
const TYPE_A_VENUE = 'Type a venue name, or choose No venue.';

const STATUS_LABEL: Record<string, string> = {
  scheduled: 'Scheduled',
  in_progress: 'In progress',
  completed: 'Final',
  cancelled: 'Cancelled',
  postponed: 'Postponed',
};

function browserTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC';
}

/** Whether a hand-entered result may be offered: the game is not scored in a book. */
function canEnterResult(game: LeagueGameListItem): boolean {
  if (game.status === 'cancelled' || game.status === 'in_progress') return false;
  return game.status !== 'completed' || game.hasManualResult;
}

function scoreLabel(game: LeagueGameListItem): string {
  if (game.homeRuns === null || game.awayRuns === null) return '—';
  return `${game.awayRuns}–${game.homeRuns}`;
}

interface VenueChoice {
  /** '' (no venue), OTHER_VENUE, or a field id. */
  selection: string;
  typedVenue: string;
}

/** "Other" with nothing typed: not saved, as only "No venue" means no venue. */
function otherVenueBlank(choice: VenueChoice): boolean {
  return choice.selection === OTHER_VENUE && choice.typedVenue.trim() === '';
}

/** The venue keys to send: a field, a typed venue, or neither. */
function venueInput(choice: VenueChoice): { fieldId?: string; venueName?: string } {
  if (choice.selection === NO_VENUE) return {};
  if (choice.selection === OTHER_VENUE) return { venueName: choice.typedVenue.trim() };
  return { fieldId: choice.selection };
}

function VenuePicker({
  fields,
  choice,
  onChange,
  inactiveField,
  compact,
}: {
  fields: FieldOption[];
  choice: VenueChoice;
  onChange: (choice: VenueChoice) => void;
  /** A field the game is on that is no longer active; shown disabled so the select is not blank. */
  inactiveField?: FieldOption | null;
  compact?: boolean;
}): JSX.Element {
  const width = compact ? '' : 'w-full';
  return (
    <>
      <select
        aria-label="Venue"
        value={choice.selection}
        onChange={(e) => onChange({ ...choice, selection: e.target.value })}
        className={`${INPUT} ${width}`}
      >
        <option value={NO_VENUE}>No venue</option>
        {inactiveField ? <option value={inactiveField.id} disabled>{inactiveField.name}</option> : null}
        {fields.map((field) => <option key={field.id} value={field.id}>{field.name}</option>)}
        <option value={OTHER_VENUE}>Other (type a venue)</option>
      </select>
      {choice.selection === OTHER_VENUE ? (
        <input
          aria-label="Venue name"
          placeholder="Venue name"
          value={choice.typedVenue}
          maxLength={200}
          onChange={(e) => onChange({ ...choice, typedVenue: e.target.value })}
          className={`${INPUT} ${width}`}
        />
      ) : null}
    </>
  );
}

function StartButton(): JSX.Element {
  const { pending } = useFormStatus();
  return <button type="submit" disabled={pending} className={PRIMARY}>{pending ? 'Starting…' : 'Start scoring'}</button>;
}

type PitcherChoices = { options: OpponentPitcherOption[]; selectedId: string | null; isLeagueGame: boolean };

/**
 * Starts the home row's book (needs its lineup); lands on the web scorer.
 * The away team's starting pitcher is required, so Start scoring first loads
 * their roster and asks for them.
 */
function StartScoringForm({ gameId, awayName }: { gameId: string; awayName: string }): JSX.Element {
  const [choices, setChoices] = useState<PitcherChoices | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  async function open(): Promise<void> {
    setLoading(true);
    setLoadError(null);
    try {
      const result = await loadOpponentPitcherOptionsAction(gameId);
      if ('error' in result) setLoadError(result.error);
      else setChoices(result);
    } catch (err) {
      console.error(`[LeagueGames] game=${gameId} pitcher choices failed:`, err);
      setLoadError("Couldn't load the other team's roster. Try again.");
    } finally {
      setLoading(false);
    }
  }

  if (!choices) {
    return (
      <span className="inline">
        <button type="button" disabled={loading} className={`${LINK} disabled:opacity-50`} onClick={() => void open()}>
          {loading ? 'Loading…' : 'Start scoring'}
        </button>
        {loadError ? <span role="alert" className="ml-2 text-xs text-red-600">{loadError}</span> : null}
      </span>
    );
  }
  return <StartScoringPitcherForm gameId={gameId} awayName={awayName} choices={choices} onCancel={() => setChoices(null)} />;
}

/** The open form; it owns the start result, so Cancel drops a stale error with it. */
function StartScoringPitcherForm({
  gameId,
  awayName,
  choices,
  onCancel,
}: {
  gameId: string;
  awayName: string;
  choices: PitcherChoices;
  onCancel: () => void;
}): JSX.Element {
  const [error, formAction] = useFormState(startGameAction, null);
  return (
    <form action={formAction} className="w-full space-y-2 rounded-md border border-gray-200 p-2">
      <input type="hidden" name="gameId" value={gameId} />
      <OpponentPitcherFields
        opponentName={awayName}
        options={choices.options}
        selectedId={choices.selectedId}
        allowUnknownPlayer={choices.isLeagueGame}
      />
      <div className="flex items-center gap-3">
        <StartButton />
        <button type="button" className={LINK} onClick={onCancel}>Cancel</button>
      </div>
      {error ? <p role="alert" className="text-xs text-red-600">{error}</p> : null}
    </form>
  );
}

function AddGameForm({
  leagueId,
  season,
  teams,
  fields,
  onDone,
}: {
  leagueId: string;
  season: string;
  teams: LeagueGamesClientProps['teams'];
  fields: FieldOption[];
  onDone: () => void;
}): JSX.Element {
  const [homeTeamId, setHomeTeamId] = useState('');
  const [awayTeamId, setAwayTeamId] = useState('');
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const [venue, setVenue] = useState<VenueChoice>({ selection: NO_VENUE, typedVenue: '' });
  const [durationMinutes, setDurationMinutes] = useState(String(DEFAULT_DURATION_MINUTES));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const venueBlank = otherVenueBlank(venue);

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (venueBlank) return;
    setPending(true);
    setError(null);
    try {
      const message = await createLeagueGameAction({
        leagueId,
        homeTeamId,
        awayTeamId,
        date,
        time,
        season,
        durationMinutes: Number(durationMinutes),
        ...venueInput(venue),
        // A field carries its own time zone; every other venue uses the browser's.
        ...(venue.selection === NO_VENUE || venue.selection === OTHER_VENUE
          ? { timeZone: browserTimeZone() }
          : {}),
      });
      if (message) {
        setError(message);
        return;
      }
      onDone();
    } catch (thrown) {
      console.error(`[league-games] add game failed league=${leagueId}`, thrown);
      setError(SOMETHING_WRONG);
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit} className="rounded-lg border border-gray-200 bg-white p-4 space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-xs text-gray-600 space-y-1 block">
          Home team
          <select required value={homeTeamId} onChange={(e) => setHomeTeamId(e.target.value)} className={`${INPUT} w-full`}>
            <option value="">Choose a team</option>
            {teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
          </select>
        </label>
        <label className="text-xs text-gray-600 space-y-1 block">
          Away team
          <select required value={awayTeamId} onChange={(e) => setAwayTeamId(e.target.value)} className={`${INPUT} w-full`}>
            <option value="">Choose a team</option>
            {teams.filter((team) => team.id !== homeTeamId).map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
          </select>
        </label>
        <label className="text-xs text-gray-600 space-y-1 block">
          Date
          <input required type="date" value={date} onChange={(e) => setDate(e.target.value)} className={`${INPUT} w-full`} />
        </label>
        <label className="text-xs text-gray-600 space-y-1 block">
          Start time
          <input required type="time" value={time} onChange={(e) => setTime(e.target.value)} className={`${INPUT} w-full`} />
        </label>
        <label className="text-xs text-gray-600 space-y-1 block">
          Length (minutes)
          <input
            required
            type="number"
            min={30}
            max={480}
            step={5}
            value={durationMinutes}
            onChange={(e) => setDurationMinutes(e.target.value)}
            className={`${INPUT} w-full`}
          />
        </label>
        <div className="text-xs text-gray-600 space-y-1 block">
          <span className="block">Venue (optional)</span>
          <VenuePicker fields={fields} choice={venue} onChange={setVenue} />
          {venueBlank ? <span className="block text-red-600">{TYPE_A_VENUE}</span> : null}
          {fields.length === 0 ? (
            <span className="block text-gray-500">
              No fields saved yet.{' '}
              <Link href={`/league/admin/fields?leagueId=${encodeURIComponent(leagueId)}`} className={LINK}>Add fields</Link>
            </span>
          ) : null}
        </div>
      </div>
      {error ? <p role="alert" className="text-sm text-red-600">{error}</p> : null}
      <div className="flex gap-2">
        <button type="submit" disabled={pending || venueBlank} className={PRIMARY}>
          {pending ? 'Adding…' : 'Add game'}
        </button>
        <button type="button" onClick={onDone} className={BUTTON}>Close</button>
      </div>
    </form>
  );
}

function initialVenue(game: LeagueGameListItem): VenueChoice {
  if (game.fieldId) return { selection: game.fieldId, typedVenue: '' };
  if (game.venueName) return { selection: OTHER_VENUE, typedVenue: game.venueName };
  return { selection: NO_VENUE, typedVenue: '' };
}

function EditGameRow({ game, fields, onDone }: { game: LeagueGameListItem; fields: FieldOption[]; onDone: () => void }): JSX.Element {
  const zone = game.timeZone ?? browserTimeZone();
  const current = utcToZonedDateTime(game.scheduledAt, zone);
  const [date, setDate] = useState(current.date);
  const [time, setTime] = useState(current.time);
  const startingVenue = initialVenue(game);
  const [venue, setVenue] = useState<VenueChoice>(startingVenue);
  const [durationMinutes, setDurationMinutes] = useState(String(game.durationMinutes));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inactiveField =
    game.fieldId && !fields.some((field) => field.id === game.fieldId)
      ? { id: game.fieldId, name: game.venueName ?? 'Saved field' }
      : null;
  const venueChanged =
    venue.selection !== startingVenue.selection || venue.typedVenue.trim() !== startingVenue.typedVenue.trim();
  const durationChanged = Number(durationMinutes) !== game.durationMinutes;
  const venueBlank = otherVenueBlank(venue);

  /**
   * Only a changed venue control is sent, so an untouched edit leaves the venue alone.
   * Only "No venue" clears it; "Other" left blank is not saved.
   */
  function venueUpdate(): { fieldId?: string | null; venueName?: string | null } {
    if (!venueChanged) return {};
    if (venue.selection === NO_VENUE) return { fieldId: null, venueName: null };
    if (venue.selection === OTHER_VENUE) return { venueName: venue.typedVenue.trim() };
    return { fieldId: venue.selection };
  }

  async function save(): Promise<void> {
    if (venueBlank) return;
    setPending(true);
    setError(null);
    try {
      const message = await updateLeagueGameAction({
        leagueGameId: game.id,
        date,
        time,
        timeZone: zone,
        ...venueUpdate(),
        ...(durationChanged ? { durationMinutes: Number(durationMinutes) } : {}),
      });
      if (message) {
        setError(message);
        return;
      }
      onDone();
    } catch (thrown) {
      console.error(`[league-games] edit failed league_game=${game.id}`, thrown);
      setError(SOMETHING_WRONG);
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <input type="date" aria-label="Date" value={date} onChange={(e) => setDate(e.target.value)} className={INPUT} />
      <input type="time" aria-label="Start time" value={time} onChange={(e) => setTime(e.target.value)} className={INPUT} />
      <VenuePicker fields={fields} choice={venue} onChange={setVenue} inactiveField={inactiveField} compact />
      <input
        type="number"
        aria-label="Length (minutes)"
        min={30}
        max={480}
        step={5}
        value={durationMinutes}
        onChange={(e) => setDurationMinutes(e.target.value)}
        className={`${INPUT} w-20`}
      />
      <button type="button" disabled={pending || venueBlank} onClick={save} className={BUTTON}>
        {pending ? 'Saving…' : 'Save'}
      </button>
      <button type="button" onClick={onDone} className={BUTTON}>Close</button>
      {venueBlank ? <span className="text-xs text-red-600">{TYPE_A_VENUE}</span> : null}
      {error ? <span role="alert" className="text-xs text-red-600">{error}</span> : null}
    </div>
  );
}

function GameRow({ game, fields, isLeagueAdmin }: { game: LeagueGameListItem; fields: FieldOption[]; isLeagueAdmin: boolean }): JSX.Element {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const editable = isLeagueAdmin && game.status !== 'completed' && game.status !== 'cancelled';

  async function cancel(): Promise<void> {
    const label = `${game.away.name} at ${game.home.name}`;
    if (!confirm(`Cancel ${label}? Both teams will see it as cancelled.`)) return;
    setCancelling(true);
    setError(null);
    try {
      const message = await cancelLeagueGameAction(game.id);
      if (message) {
        setError(message);
        return;
      }
      router.refresh();
    } catch (thrown) {
      console.error(`[league-games] cancel failed league_game=${game.id}`, thrown);
      setError(SOMETHING_WRONG);
    } finally {
      setCancelling(false);
    }
  }

  return (
    <tr className="border-t border-gray-100 align-top">
      <td className="px-3 py-2 whitespace-nowrap text-sm text-gray-900">
        {formatDate(game.scheduledAt, game.timeZone)}
        <div className="text-xs text-gray-500">
          {formatTime(game.scheduledAt, game.timeZone)} · {game.durationMinutes} min
        </div>
      </td>
      <td className="px-3 py-2 text-sm text-gray-900">{game.home.name}</td>
      <td className="px-3 py-2 text-sm text-gray-900">{game.away.name}</td>
      <td className="px-3 py-2 text-sm text-gray-600">{game.venueName ?? '—'}</td>
      <td className="px-3 py-2 text-sm text-gray-600">
        {STATUS_LABEL[game.status] ?? game.status}
        {game.needsSettling ? <div className="text-xs text-amber-700">Books disagree</div> : null}
      </td>
      <td className="px-3 py-2 text-sm text-gray-900 whitespace-nowrap">{scoreLabel(game)}</td>
      <td className="px-3 py-2 space-y-1">
        {editing ? (
          <EditGameRow game={game} fields={fields} onDone={() => { setEditing(false); router.refresh(); }} />
        ) : (
          <div className="flex flex-wrap gap-x-3 gap-y-1">
            {editable ? <button type="button" className={LINK} onClick={() => setEditing(true)}>Edit time/venue</button> : null}
            {game.home.gameId && game.status === 'in_progress' ? (
              <Link href={`/games/${game.home.gameId}/score`} className={LINK}>Score on web</Link>
            ) : null}
            {game.home.gameId && (game.status === 'scheduled' || game.status === 'in_progress') ? (
              <Link href={`/games/${game.home.gameId}/lineup`} className={LINK}>Set home lineup</Link>
            ) : null}
            {game.home.gameId && game.status === 'scheduled' ? <StartScoringForm gameId={game.home.gameId} awayName={game.away.name} /> : null}
            {isLeagueAdmin && canEnterResult(game) ? (
              <Link href={`/league/admin/games/${game.id}/result`} className={LINK}>
                {game.hasManualResult ? 'Edit result' : 'Enter result'}
              </Link>
            ) : null}
            {editable ? (
              <button type="button" disabled={cancelling} className="text-xs font-medium text-red-600 hover:underline disabled:opacity-50" onClick={cancel}>
                {cancelling ? 'Cancelling…' : 'Cancel'}
              </button>
            ) : null}
          </div>
        )}
        {error ? <p role="alert" className="text-xs text-red-600">{error}</p> : null}
      </td>
    </tr>
  );
}

export function LeagueGamesClient({ leagueId, season, seasons, fields, isLeagueAdmin, teams, games, unmatchedCount }: LeagueGamesClientProps): JSX.Element {
  const router = useRouter();
  const searchParams = useSearchParams();

  function chooseSeason(next: string): void {
    const params = new URLSearchParams(searchParams.toString());
    params.set('leagueId', leagueId);
    params.set('season', next);
    router.push(`/league/admin/games?${params.toString()}`);
  }

  const [adding, setAdding] = useState(false);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link href={`/league/admin/games/unmatched?leagueId=${leagueId}`} className={LINK}>
          Unknown players{unmatchedCount > 0 ? ` (${unmatchedCount})` : ''}
        </Link>
        {isLeagueAdmin && season && !adding ? (
          <button type="button" className={PRIMARY} onClick={() => setAdding(true)}>Add game</button>
        ) : null}
      </div>
      {seasons.length > 0 ? (
        <label className="text-xs text-gray-600 flex items-center gap-2">
          Season
          <select value={season ?? ''} onChange={(e) => chooseSeason(e.target.value)} className={INPUT}>
            {seasons.map((option) => <option key={option} value={option}>{option}</option>)}
          </select>
        </label>
      ) : null}
      {!season ? <p className="text-sm text-gray-500">Set the league&apos;s current season in League Admin before scheduling games.</p> : null}
      {adding && season ? <AddGameForm leagueId={leagueId} season={season} teams={teams} fields={fields} onDone={() => { setAdding(false); router.refresh(); }} /> : null}
      {games.length === 0 ? (
        <p className="text-sm text-gray-500">No league games scheduled for this season.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-gray-200 bg-white">
          <table className="w-full text-left">
            <thead className="text-xs text-gray-500">
              <tr>
                <th className="px-3 py-2 font-medium">When</th>
                <th className="px-3 py-2 font-medium">Home</th>
                <th className="px-3 py-2 font-medium">Away</th>
                <th className="px-3 py-2 font-medium">Venue</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 font-medium">Score (away–home)</th>
                <th className="px-3 py-2 font-medium"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {games.map((game) => <GameRow key={game.id} game={game} fields={fields} isLeagueAdmin={isLeagueAdmin} />)}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

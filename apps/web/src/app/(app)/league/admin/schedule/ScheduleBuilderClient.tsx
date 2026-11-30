'use client';

import { useMemo, useState, type JSX } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { ScheduleDraftView } from '@/lib/services/league-schedule/schedule-drafts';
import {
  discardScheduleDraftAction,
  publishScheduleDraftAction,
  removeDraftGameAction,
} from './actions';
import { DraftGameDialog, type DraftGameDraft } from './DraftGameDialog';
import { DraftGameList } from './DraftGameList';
import { DraftSummaryTable } from './DraftSummaryTable';
import { groupGamesByLocalDate, nameMap, type DisplayGame } from './draft-display';
import { ScheduleSettingsForm } from './ScheduleSettingsForm';
import { BUTTON, DANGER, ERROR_TEXT, PRIMARY, WARNING_LINE } from './schedule-styles';

interface ScheduleBuilderClientProps {
  leagueId: string;
  leagueName: string;
  isLeagueAdmin: boolean;
  currentSeason: string;
  view: ScheduleDraftView;
}

const RERUN_CONFIRM = 'Re-running replaces this draft, including your changes.';
const SOMETHING_WRONG = 'Something went wrong. Please try again.';
const PUBLISH_UNKNOWN = 'Reload to see whether the schedule was published.';
const DISCARD_CONFIRM =
  'Discard this schedule draft? It closes without publishing any games, and it cannot be reopened.';

/** The one action the builder runs at a time; every control waits while it runs. */
type PendingAction = 'build' | 'save' | 'remove' | 'discard' | 'publish';

type DialogState = { title: string; initial: DraftGameDraft } | null;

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

export function ScheduleBuilderClient({
  leagueId,
  leagueName,
  isLeagueAdmin,
  currentSeason,
  view,
}: ScheduleBuilderClientProps): JSX.Element {
  const router = useRouter();
  const [rerunOpen, setRerunOpen] = useState(false);
  const [dialog, setDialog] = useState<DialogState>(null);
  const [busyGameId, setBusyGameId] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [published, setPublished] = useState<{ gamesCreated: number; season: string } | null>(null);
  // Kept across the refresh that follows, which may find no open draft.
  const [publishUnknown, setPublishUnknown] = useState<{ message: string; season: string } | null>(
    null,
  );

  const teamNames = useMemo(() => nameMap(view.teams), [view.teams]);
  const groups = useMemo(
    () => groupGamesByLocalDate(view.games, view.fields),
    [view.games, view.fields],
  );
  const activeFields = view.fields.filter((field) => field.isActive);
  const settings = view.settings;
  const blockingCount = view.games.filter((game) => game.check.blocking !== null).length;
  const gameCount = view.games.length;
  const busy = pendingAction !== null;
  const trackPending = (action: PendingAction) => (pending: boolean) =>
    setPendingAction(pending ? action : null);

  const settingsForm = (
    <ScheduleSettingsForm
      leagueId={leagueId}
      initialSettings={settings ?? view.lastSettings}
      defaultSeason={currentSeason}
      fields={activeFields}
      teamCount={view.teams.length}
      divisionCount={view.divisions.length}
      confirmMessage={view.draftId ? RERUN_CONFIRM : undefined}
      busy={busy}
      onPendingChange={trackPending('build')}
      onCancel={view.draftId ? () => setRerunOpen(false) : undefined}
      onBuilt={() => {
        setRerunOpen(false);
        setPublished(null);
        setPublishUnknown(null);
        setError(null);
      }}
    />
  );

  const gamesHref = (season: string) =>
    `/league/admin/games?leagueId=${encodeURIComponent(leagueId)}&season=${encodeURIComponent(season)}`;
  const publishedLine = published ? (
    <p className="rounded-md border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-800">
      {plural(published.gamesCreated, 'game', 'games')} created.{' '}
      <Link
        href={gamesHref(published.season)}
        className="font-medium text-brand-700 hover:underline"
      >
        View league games
      </Link>
    </p>
  ) : null;
  const publishUnknownLine = publishUnknown ? (
    <p role="alert" className={WARNING_LINE}>
      <span>{publishUnknown.message}</span>{' '}
      <Link
        href={gamesHref(publishUnknown.season)}
        className="font-medium text-brand-700 hover:underline"
      >
        Check league games
      </Link>
    </p>
  ) : null;

  if (!view.draftId || !settings) {
    return (
      <div className="space-y-4">
        <div>
          <h1 className="text-xl font-semibold text-gray-900">Schedule</h1>
          <p className="text-sm text-gray-500">{leagueName}</p>
        </div>
        {publishUnknownLine}
        {publishedLine}
        {isLeagueAdmin ? (
          settingsForm
        ) : (
          <p className="text-sm text-gray-500">
            No schedule draft is open. League admins build the season schedule here.
          </p>
        )}
      </div>
    );
  }

  // The draft and revision on screen, so publish and discard act on the draft the admin reviewed
  // (and game saves and removals on the draft shown).
  const reviewed = {
    leagueId,
    draftId: view.draftId,
    ...(view.revision !== null ? { revision: view.revision } : {}),
  };

  async function discard(): Promise<void> {
    if (!confirm(DISCARD_CONFIRM)) return;
    setPendingAction('discard');
    setError(null);
    try {
      const result = await discardScheduleDraftAction(reviewed);
      if (!result.ok) {
        setError(result.error);
        if (result.code === 'conflict') router.refresh();
      }
    } catch (thrown) {
      console.error(`[league-schedule] discard failed league=${leagueId}`, thrown);
      setError(SOMETHING_WRONG);
    } finally {
      setPendingAction(null);
    }
  }

  async function publish(season: string): Promise<void> {
    const unplacedNote =
      view.unplaced.length > 0
        ? ` ${plural(view.unplaced.length, 'matchup is', 'matchups are')} still not placed.`
        : '';
    const question = `Publish ${plural(gameCount, 'game', 'games')} to ${season}? Both teams will see each game on their schedule.${unplacedNote}`;
    if (!confirm(question)) return;
    setPendingAction('publish');
    setError(null);
    setPublishUnknown(null);
    try {
      const result = await publishScheduleDraftAction(reviewed);
      if (!result.ok) {
        if (result.outcomeUnknown) {
          setPublishUnknown({ message: result.error, season });
          router.refresh();
          return;
        }
        setError(result.error);
        if (result.code === 'conflict') router.refresh();
        return;
      }
      setPublished({ gamesCreated: result.data.gamesCreated, season });
    } catch (thrown) {
      // The games may have been created before the response was lost.
      console.error(`[league-schedule] publish failed league=${leagueId}`, thrown);
      setPublishUnknown({ message: PUBLISH_UNKNOWN, season });
      router.refresh();
    } finally {
      setPendingAction(null);
    }
  }

  async function remove(display: DisplayGame): Promise<void> {
    const away = teamNames.get(display.game.awayTeamId) ?? 'Unknown team';
    const home = teamNames.get(display.game.homeTeamId) ?? 'Unknown team';
    if (!confirm(`Remove ${away} @ ${home} from the draft?`)) return;
    setPendingAction('remove');
    setBusyGameId(display.game.id);
    setError(null);
    try {
      const result = await removeDraftGameAction({
        leagueId,
        draftId: reviewed.draftId,
        draftGameId: display.game.id,
      });
      if (!result.ok) setError(result.error);
    } catch (thrown) {
      console.error(`[league-schedule] remove failed league=${leagueId}`, thrown);
      setError(SOMETHING_WRONG);
    } finally {
      setBusyGameId(null);
      setPendingAction(null);
    }
  }

  const defaultFieldId =
    settings.fields.find((chosen) => activeFields.some((field) => field.id === chosen.fieldId))
      ?.fieldId ?? '';
  const newGame = (homeTeamId: string, awayTeamId: string): DraftGameDraft => ({
    homeTeamId,
    awayTeamId,
    fieldId: defaultFieldId,
    date: '',
    time: '',
    durationMinutes: settings.gameLengthMinutes,
  });
  const dialogFields = (fieldId: string) =>
    view.fields.filter((field) => field.isActive || field.id === fieldId);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-gray-900">
            Schedule — {settings.season} draft
          </h1>
          <p className="text-sm text-gray-500">
            {leagueName}, {settings.startDate} to {settings.endDate}
          </p>
        </div>
        {isLeagueAdmin ? (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setRerunOpen(true)}
              disabled={busy || rerunOpen}
              className={BUTTON}
            >
              Re-run
            </button>
            <button type="button" onClick={discard} disabled={busy} className={DANGER}>
              {pendingAction === 'discard' ? 'Discarding…' : 'Discard'}
            </button>
            <button
              type="button"
              onClick={() => publish(settings.season)}
              disabled={busy || gameCount === 0}
              className={PRIMARY}
            >
              {pendingAction === 'publish'
                ? 'Publishing…'
                : `Publish ${plural(gameCount, 'game', 'games')}`}
            </button>
          </div>
        ) : (
          <p className="text-xs text-gray-500">Read only: league admins edit and publish.</p>
        )}
      </div>

      {error ? (
        <p role="alert" className={ERROR_TEXT}>
          {error}
        </p>
      ) : null}
      {publishUnknownLine}
      {publishedLine}

      <div className="space-y-2">
        {view.unplaced.length > 0 ? (
          <p className={WARNING_LINE}>
            {plural(view.unplaced.length, 'matchup', 'matchups')} could not be placed. They are
            listed under Not placed below.
          </p>
        ) : null}
        {blockingCount > 0 ? (
          <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            {plural(blockingCount, 'game clashes', 'games clash')} with another game on the same
            field or team. Move or remove {blockingCount === 1 ? 'it' : 'them'} before publishing.
          </p>
        ) : null}
        {view.warnings.map((warning) => (
          <p key={warning} className={WARNING_LINE}>
            {warning}
          </p>
        ))}
      </div>

      {rerunOpen && isLeagueAdmin ? settingsForm : null}

      <DraftSummaryTable
        summary={view.summary}
        teamNames={teamNames}
        showDivisions={settings.matchups.mode === 'division_weighted'}
        showDoubleheaders={settings.allowDoubleheaders}
      />

      {isLeagueAdmin ? (
        <button
          type="button"
          onClick={() => setDialog({ title: 'Add game', initial: newGame('', '') })}
          disabled={busy}
          className={BUTTON}
        >
          Add game
        </button>
      ) : null}

      <DraftGameList
        groups={groups}
        unplaced={view.unplaced}
        teamNames={teamNames}
        canEdit={isLeagueAdmin}
        showDivisions={settings.matchups.mode === 'division_weighted'}
        busyGameId={busyGameId}
        disabled={busy}
        onEdit={(display) =>
          setDialog({
            title: 'Edit game',
            initial: {
              draftGameId: display.game.id,
              homeTeamId: display.game.homeTeamId,
              awayTeamId: display.game.awayTeamId,
              fieldId: display.field ? display.game.fieldId : '',
              date: display.field ? display.date : '',
              time: display.field ? display.time : '',
              durationMinutes: display.game.durationMinutes,
            },
          })
        }
        onRemove={remove}
        onPlace={(teamA, teamB) =>
          setDialog({ title: 'Place matchup', initial: newGame(teamA, teamB) })
        }
      />

      {dialog && isLeagueAdmin ? (
        <DraftGameDialog
          leagueId={leagueId}
          draftId={reviewed.draftId}
          title={dialog.title}
          initial={dialog.initial}
          teams={view.teams}
          fields={dialogFields(dialog.initial.fieldId)}
          onClose={() => setDialog(null)}
          onPendingChange={trackPending('save')}
          onSaved={() => setDialog(null)}
        />
      ) : null}
    </div>
  );
}

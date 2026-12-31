import type { JSX } from 'react';
import { Metadata } from 'next';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/stateless-client';
import { createServerClient } from '@/lib/supabase/server';
import { getActiveLeague } from '@/lib/active-league';
import { getUserAccess } from '@/lib/user-access';
import { getTeamFeatures } from '@/lib/features/effective-features';
import {
  Feature,
  formatDate,
  formatTime,
  utcToZonedDateTime,
  weAreHome,
  leagueGameControlRefusal,
  isScorerRole,
  type GameRsvpStatus,
} from '@baseball/shared';
import { CancelGameForm } from './CancelGameForm';
import { StartGameForm } from './StartGameForm';
import { loadOpponentPitcherOptions } from '@/lib/games/opponent-starting-pitcher';
import { LocationMap } from '@/components/maps/LocationMap';
import { EditGameButton, ResetGameForm, RecalculateScoresForm, RemoveImportButton } from './GameDetailClient';
import { loadGameImportState } from '@/lib/games/game-import-state';
import { GameTakeaways } from './GameTakeaways';
import { ReconciliationPanel } from './ReconciliationPanel';
import { RsvpButtons } from './RsvpButtons';
import { UnmatchedPlayersPanel } from '@/components/league-games/UnmatchedPlayersPanel';
import { loadRosterOptions } from '@/lib/league-games/placeholder-rosters';
import { listUnmatchedPlaceholders } from '@/lib/services/league-games/placeholders';
import { AttendancePanel } from './AttendancePanel';
import { loadReconciliationForGame } from '@/lib/dual-scorekeeper/load';
import { getGameWeaknesses, listGameRsvpsForPlayers } from '@baseball/database';

export const metadata: Metadata = { title: 'Game' };

const STATUS_STYLES: Record<string, { pill: string; label: string }> = {
  scheduled:   { pill: 'bg-blue-50 text-blue-700 border-blue-200',    label: 'Scheduled' },
  in_progress: { pill: 'bg-green-50 text-green-700 border-green-200', label: 'In Progress' },
  completed:   { pill: 'bg-gray-100 text-gray-600 border-gray-200',   label: 'Final' },
  cancelled:   { pill: 'bg-red-50 text-red-700 border-red-200',       label: 'Cancelled' },
  postponed:   { pill: 'bg-amber-50 text-amber-700 border-amber-200', label: 'Postponed' },
};

export default async function GameDetailPage({
  params,
}: {
  params: { gameId: string };
}): Promise<JSX.Element | null> {
  const auth = createServerClient();
  const { data: { user } } = await auth.auth.getUser();
  if (!user) return null;

  const db = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );

  const { data: game } = await db
    .from('games')
    .select('*')
    .eq('id', params.gameId)
    .single();

  if (!game) notFound();

  const [{ isCoach, isPlatformAdmin, role }, teamFeatures] = await Promise.all([
    getUserAccess(game.team_id, user.id),
    getTeamFeatures(game.team_id),
  ]);
  // Prep practices are an AI practice tool (and live under practice planning).
  const canUseAiPractice = teamFeatures.has(Feature.PRACTICE_PLANNING) && teamFeatures.has(Feature.AI_PRACTICE);
  const canExportToMaxPreps = isCoach && game.status === 'completed' && teamFeatures.has(Feature.MAXPREPS_EXPORT);
  // Coaches and scorekeepers run the book: set the lineup and start the game.
  const canScore = isCoach || isScorerRole(role);

  // Non-admin users must be team members to view
  if (!isCoach && !isPlatformAdmin) {
    const { data: membership } = await db
      .from('team_members')
      .select('role')
      .eq('team_id', game.team_id)
      .eq('user_id', user.id)
      .single();
    if (!membership) notFound();
  }

  // RSVP is only actionable while the game hasn't started.
  const rsvpRelevant = game.status === 'scheduled' || game.status === 'postponed';

  // For non-coach viewers, resolve which players they may RSVP for: their own
  // player record on this team, plus any linked children (parent_player_links).
  let rsvpPlayers: { playerId: string; playerName: string; status: GameRsvpStatus | null }[] = [];
  if (!isCoach && rsvpRelevant) {
    const [selfPlayerResult, linkedResult] = await Promise.all([
      db
        .from('players')
        .select('id, first_name, last_name')
        .eq('team_id', game.team_id)
        .eq('user_id', user.id)
        .eq('is_active', true)
        .maybeSingle(),
      db
        .from('parent_player_links')
        .select('player_id, players(id, first_name, last_name, team_id, is_active)')
        .eq('parent_user_id', user.id),
    ]);

    if (selfPlayerResult.error) {
      console.error('[GameDetail] self player lookup failed', { gameId: params.gameId, err: selfPlayerResult.error });
    }
    if (linkedResult.error) {
      console.error('[GameDetail] linked player lookup failed', { gameId: params.gameId, err: linkedResult.error });
    }

    const candidatesById = new Map<string, { id: string; first_name: string; last_name: string }>();
    if (selfPlayerResult.data) candidatesById.set(selfPlayerResult.data.id, selfPlayerResult.data);
    for (const link of linkedResult.data ?? []) {
      const raw = link.players as unknown;
      const p = (Array.isArray(raw) ? raw[0] : raw) as
        | { id: string; first_name: string; last_name: string; team_id: string; is_active: boolean }
        | null;
      if (p && p.team_id === game.team_id && p.is_active) candidatesById.set(p.id, p);
    }

    const candidates = Array.from(candidatesById.values());
    if (candidates.length > 0) {
      // RSVP status is secondary to the rest of the page — a transient fetch
      // failure here should degrade to "no status shown", not 500 the page.
      let statusByPlayer = new Map<string, GameRsvpStatus>();
      try {
        const existingRsvps = await listGameRsvpsForPlayers(
          db as never,
          [params.gameId],
          candidates.map((c) => c.id),
        );
        statusByPlayer = new Map(existingRsvps.map((r) => [r.playerId, r.status]));
      } catch (err) {
        console.error('[GameDetail] RSVP lookup failed', { gameId: params.gameId, err });
      }
      rsvpPlayers = candidates.map((c) => ({
        playerId: c.id,
        playerName: `${c.first_name} ${c.last_name}`,
        status: statusByPlayer.get(c.id) ?? null,
      }));
    }
  }

  const [{ count: lineupCount }, { count: opponentLineupCount }] = await Promise.all([
    db
      .from('game_lineups')
      .select('id', { count: 'exact', head: true })
      .eq('game_id', params.gameId),
    db
      .from('opponent_game_lineups')
      .select('id', { count: 'exact', head: true })
      .eq('game_id', params.gameId),
  ]);

  const hasLineup = (lineupCount ?? 0) > 0;
  const hasOpponentLineup = (opponentLineupCount ?? 0) > 0;

  // Start Game requires their starting pitcher: their players to pick from,
  // read only where the start form shows.
  const opponentPitcherChoices =
    game.status === 'scheduled' && hasLineup && canScore && game.opponent_name?.trim()
      ? await loadOpponentPitcherOptions(db, {
          gameId: params.gameId,
          opponentTeamId: (game.opponent_team_id as string | null) ?? null,
          leagueGameId: (game.league_game_id as string | null) ?? null,
        })
      : null;

  // Fetch opponent teams for the edit form (team-owned + league)
  const { data: teamOpponents } = await db
    .from('opponent_teams')
    .select('id, name, city')
    .eq('team_id', game.team_id)
    .order('name');

  let leagueOpponents: { id: string; name: string; city: string | null }[] = [];
  const league = await getActiveLeague(game.team_id);
  if (league) {
    const { data: leagueMembers } = await db
      .from('league_members')
      .select('opponent_team_id, opponent_teams(id, name, city)')
      .eq('league_id', league.id)
      .not('opponent_team_id', 'is', null);
    leagueOpponents = (leagueMembers ?? [])
      .filter((m) => m.opponent_teams)
      .map((m) => {
        const ot = Array.isArray(m.opponent_teams) ? m.opponent_teams[0] : m.opponent_teams;
        return { id: ot.id, name: ot.name, city: ot.city };
      });
  }

  const allOpponentTeams = [...(teamOpponents ?? []), ...leagueOpponents];
  const uniqueOpponentTeams = Array.from(
    new Map(allOpponentTeams.map((t) => [t.id, t])).values(),
  ).sort((a, b) => a.name.localeCompare(b.name));

  const statusStyle = STATUS_STYLES[game.status] ?? STATUS_STYLES.scheduled;
  const isHome = weAreHome(game.location_type, game.neutral_home_team);
  const locationLabel =
    game.location_type === 'home' ? 'Home'
    : game.location_type === 'away' ? 'Away'
    : `Neutral site (${game.neutral_home_team === 'opponent' ? 'away' : 'home'})`;
  const vsAt = isHome ? 'vs' : '@';
  const isCompleted = game.status === 'completed';
  // The same rules the services enforce: a league game is edited and
  // cancelled from League Games, and a row whose result the league wrote has
  // no book to recalculate or reset.
  const canEditGame = isCoach && !leagueGameControlRefusal('edit', game);
  // A GameChanger import has no plays: it is replaced (Import again) or taken
  // out (Remove import), never recalculated, reset, rescored or re-lined up.
  const importState = await loadGameImportState(db, game);
  const isImported = importState.imported !== null;
  const canImport = isCoach && importState.importable;
  const canRecalculate =
    isCoach &&
    !isImported &&
    (isCompleted || game.status === 'in_progress') &&
    !leagueGameControlRefusal('recalculate', game);
  const canReset = isCoach && !isImported && game.status !== 'scheduled' && !leagueGameControlRefusal('reset', game);
  const canCancel = isCoach && !leagueGameControlRefusal('cancel', game);
  // Treat NULL, empty, and whitespace-only opponent names as TBD. opponentForChild
  // is the empty-string normalisation passed to client components that key TBD
  // off `!opponentName`.
  const opponentTrimmed = game.opponent_name?.trim() ?? '';
  const opponentDisplay = opponentTrimmed || 'TBD';
  const opponentForChild = opponentTrimmed;

  // Tier 6 F2: compute weakness takeaways for completed games when the viewer is a coach.
  let weaknesses: Awaited<ReturnType<typeof getGameWeaknesses>> = [];
  let weaknessesUnavailable = false;
  let lostGame = false;
  if (isCompleted && isCoach) {
    const weHome = weAreHome(game.location_type, game.neutral_home_team);
    const ourScore = weHome ? game.home_score : game.away_score;
    const theirScore = weHome ? game.away_score : game.home_score;
    lostGame = ourScore < theirScore;

    try {
      weaknesses = await getGameWeaknesses(db as never, params.gameId, game.team_id);
    } catch (err) {
      console.error('[GameDetail] getGameWeaknesses failed', {
        gameId: params.gameId,
        teamId: game.team_id,
        err,
      });
      weaknessesUnavailable = true;
      weaknesses = [];
    }
  }

  // Prefill the edit form with the game-local wall clock. This page renders on
  // a UTC server, so the host zone is never the right one.
  const { date: scheduledDate, time: scheduledTime } = utcToZonedDateTime(game.scheduled_at, game.time_zone);

  // Dual scorekeeper: surface the reconciliation panel once the game is done.
  const reconciliation = isCompleted ? await loadReconciliationForGame(db, params.gameId, user.id) : null;

  // League games: unknown players still to be matched, for those who may match them.
  const unmatched =
    isCompleted && game.league_game_id
      ? await listUnmatchedPlaceholders(db, user.id, { leagueGameId: game.league_game_id as string })
      : null;
  const unmatchedPlaceholders = unmatched?.ok ? unmatched.data.placeholders.filter((p) => p.canResolve) : [];
  const placeholderRosters = await loadRosterOptions(db, unmatchedPlaceholders.map((p) => p.teamId));

  return (
    <div className="p-8 max-w-2xl">
      {/* ── Back link ──────────────────────────────────────────── */}
      <Link href="/games" className="text-sm text-brand-700 hover:underline">
        ← Back to schedule
      </Link>

      {/* ── Header ─────────────────────────────────────────────── */}
      <div className="mt-4 mb-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">
              {vsAt} {opponentDisplay}
            </h1>
            <p className="text-gray-500 text-sm mt-1">
              {formatDate(game.scheduled_at, game.time_zone)} · {formatTime(game.scheduled_at, game.time_zone)}
            </p>
          </div>
          <span
            className={`shrink-0 text-xs font-semibold px-3 py-1 rounded-full border ${statusStyle.pill}`}
          >
            {statusStyle.label}
          </span>
        </div>

        {/* ── Action row ─────────────────────────────────────── */}
        <div className="flex items-center gap-3 mt-4">
          <Link
            href={`/games/${game.id}/notes`}
            className="text-sm text-gray-700 border border-gray-200 bg-white hover:bg-gray-50 px-4 py-2 rounded-lg font-medium transition-colors"
          >
            Notes
          </Link>
          {(game.status === 'completed' || game.status === 'in_progress') && (
            <>
              <Link
                href={`/games/${game.id}/stats`}
                className="text-sm text-gray-700 border border-gray-200 bg-white hover:bg-gray-50 px-4 py-2 rounded-lg font-medium transition-colors"
              >
                Stats
              </Link>
              <Link
                href={`/games/${game.id}/history`}
                className="text-sm text-gray-700 border border-gray-200 bg-white hover:bg-gray-50 px-4 py-2 rounded-lg font-medium transition-colors"
              >
                History
              </Link>
            </>
          )}
          {canExportToMaxPreps && (
            <Link
              href={`/games/${game.id}/maxpreps`}
              className="text-sm text-gray-700 border border-gray-200 bg-white hover:bg-gray-50 px-4 py-2 rounded-lg font-medium transition-colors"
            >
              Export to MaxPreps
            </Link>
          )}
          {canImport && !isImported && (
            <Link
              href={`/teams/${game.team_id}/import/gamechanger?gameId=${game.id}`}
              className="text-sm text-gray-700 border border-gray-200 bg-white hover:bg-gray-50 px-4 py-2 rounded-lg font-medium transition-colors"
            >
              Import from GameChanger
            </Link>
          )}
        </div>
      </div>

      {/* ── GameChanger import (an imported game's banner) ──────── */}
      {importState.imported && (
        <div className="rounded-xl border border-gray-200 bg-gray-50 px-5 py-4 mb-6">
          <p className="text-sm text-gray-700">
            {`Imported from GameChanger on ${formatDate(importState.imported.importedAt, game.time_zone)} by ${
              importState.imported.importedByName ?? 'a coach'
            }`}
          </p>
          {isCoach && (
            <div className="flex flex-wrap items-start gap-3 mt-3">
              {canImport && (
                <Link
                  href={`/teams/${game.team_id}/import/gamechanger?gameId=${game.id}`}
                  className="text-sm text-gray-700 border border-gray-200 bg-white hover:bg-gray-50 px-4 py-2 rounded-lg font-medium transition-colors"
                >
                  Import again
                </Link>
              )}
              <RemoveImportButton gameId={game.id} updatedAt={game.updated_at} />
            </div>
          )}
        </div>
      )}

      {/* ── RSVP (players / parents, upcoming games) ────────────── */}
      {rsvpPlayers.length > 0 && (
        <RsvpButtons gameId={game.id} players={rsvpPlayers} />
      )}

      {/* ── Takeaways (Tier 6 F2 — coaches, completed games) ────── */}
      {isCompleted && isCoach && weaknesses.length > 0 && (
        <>
          <GameTakeaways weaknesses={weaknesses} lostGame={lostGame} />
          {canUseAiPractice && (
            <div className="mb-6">
              <Link
                href={`/practices/prep/new?sourceGameId=${game.id}`}
                className="inline-block bg-amber-600 text-white font-semibold px-4 py-2 rounded-lg hover:bg-amber-700 transition-colors text-sm"
              >
                Create prep practice from these takeaways
              </Link>
            </div>
          )}
        </>
      )}
      {isCompleted && isCoach && weaknessesUnavailable && (
        <div className="mb-6 bg-gray-50 border border-gray-200 rounded-lg px-4 py-3 text-sm text-gray-600">
          Takeaways are temporarily unavailable for this game. Reload to try again.
        </div>
      )}

      {/* ── Edit game (coaches only; a league game is edited from League Games) ── */}
      {canEditGame && (
        <div className="mb-6">
          <EditGameButton
            gameId={game.id}
            opponentName={opponentForChild}
            opponentTeamId={game.opponent_team_id ?? ''}
            opponentTeams={uniqueOpponentTeams}
            scheduledDate={scheduledDate}
            scheduledTime={scheduledTime}
            scheduledAt={game.scheduled_at}
            timeZone={game.time_zone}
            locationType={game.location_type}
            neutralHomeTeam={game.neutral_home_team ?? ''}
            venueName={game.venue_name ?? ''}
            venuePlace={{
              address: game.address,
              latitude: game.latitude,
              longitude: game.longitude,
              placeId: game.place_id,
            }}
            notes={game.notes ?? ''}
            updatedAt={game.updated_at}
          />
        </div>
      )}

      {/* ── Score (completed games) ─────────────────────────────── */}
      {isCompleted && (
        <div className="bg-white rounded-xl border border-gray-200 p-6 mb-6 text-center">
          <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-4">
            Final Score
          </p>
          <div className="flex items-center justify-center gap-8">
            <div>
              <p className="text-sm text-gray-500 mb-1">Us</p>
              <p className="text-5xl font-bold text-gray-900">
                {isHome ? game.home_score : game.away_score}
              </p>
            </div>
            <div className="text-2xl text-gray-300 font-light">—</div>
            <div>
              <p className="text-sm text-gray-500 mb-1">{opponentDisplay}</p>
              <p className="text-5xl font-bold text-gray-900">
                {isHome ? game.away_score : game.home_score}
              </p>
            </div>
          </div>
        </div>
      )}

      {unmatchedPlaceholders.length > 0 && (
        <UnmatchedPlayersPanel placeholders={unmatchedPlaceholders} rosters={placeholderRosters} />
      )}

      {reconciliation && reconciliation.unsettledCount > 0 && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 mb-4 text-sm text-amber-800">
          Both teams scored this game and the scorebooks differ.
        </div>
      )}

      {reconciliation && (
        <ReconciliationPanel
          reconciliationId={reconciliation.reconciliationId}
          conflicts={reconciliation.conflicts}
          overrides={reconciliation.overrides}
          canOverride={reconciliation.canSettle}
          homeTeamLabel={reconciliation.homeTeamLabel}
          awayTeamLabel={reconciliation.awayTeamLabel}
          playerNames={reconciliation.playerNames}
        />
      )}

      {/* ── Edit Opponent Lineup (completed games — coaches only) ── */}
      {isCompleted && isCoach && !isImported && (
        <div className="mb-6">
          <Link
            href={`/games/${game.id}/opponent-lineup`}
            className="inline-block text-sm bg-gray-100 hover:bg-gray-200 px-4 py-2 rounded-lg font-medium transition-colors text-gray-700"
          >
            Edit Opponent Lineup
          </Link>
        </div>
      )}

      {/* ── Game details ────────────────────────────────────────── */}
      <div className="bg-white rounded-xl border border-gray-200 overflow-hidden mb-6">
        <div className="px-5 py-3 bg-gray-50 border-b border-gray-200">
          <h2 className="text-sm font-semibold text-gray-700">Details</h2>
        </div>
        <dl className="divide-y divide-gray-100">
          <div className="flex px-5 py-3 gap-4">
            <dt className="text-sm text-gray-500 w-32 shrink-0">Date</dt>
            <dd className="text-sm font-medium text-gray-900">
              {formatDate(game.scheduled_at, game.time_zone)}
            </dd>
          </div>
          <div className="flex px-5 py-3 gap-4">
            <dt className="text-sm text-gray-500 w-32 shrink-0">Time</dt>
            <dd className="text-sm font-medium text-gray-900">
              {formatTime(game.scheduled_at, game.time_zone)}
            </dd>
          </div>
          <div className="flex px-5 py-3 gap-4">
            <dt className="text-sm text-gray-500 w-32 shrink-0">Location</dt>
            <dd className="text-sm font-medium text-gray-900">{locationLabel}</dd>
          </div>
          {game.venue_name && (
            <div className="flex px-5 py-3 gap-4">
              <dt className="text-sm text-gray-500 w-32 shrink-0">Venue</dt>
              <dd className="text-sm font-medium text-gray-900">{game.venue_name}</dd>
            </div>
          )}
          {game.notes && (
            <div className="flex px-5 py-3 gap-4">
              <dt className="text-sm text-gray-500 w-32 shrink-0">Notes</dt>
              <dd className="text-sm text-gray-700 leading-relaxed">{game.notes}</dd>
            </div>
          )}
        </dl>
      </div>

      {/* ── Map ────────────────────────────────────────────────── */}
      {game.latitude && game.longitude && (
        <div className="mb-6">
          <LocationMap
            latitude={game.latitude}
            longitude={game.longitude}
            label={game.venue_name ?? opponentDisplay}
            placeId={game.place_id ?? undefined}
          />
        </div>
      )}

      {/* ── Attendance (coaches / team admins, upcoming games) ──── */}
      {isCoach && rsvpRelevant && (
        <AttendancePanel gameId={game.id} teamId={game.team_id} />
      )}

      {/* ── Scoring controls (scheduled — coaches and scorekeepers) ─ */}
      {game.status === 'scheduled' && canScore && !isImported && (
        <div className="bg-white border border-gray-200 rounded-xl p-5 mb-6">
          <p className="font-semibold text-gray-900 mb-1">Ready to score this game?</p>
          <p className="text-sm text-gray-500 mb-4">
            Set your lineup, then start the game to begin pitch-by-pitch scoring.
          </p>
          {!opponentTrimmed ? (
            // TBD opponents block scoring — startGameAction would fail trying to
            // auto-create an opponent_teams row with a NULL/empty name. The banner
            // above already prompts the coach to fill in the opponent first.
            <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
              Set the opponent above before configuring lineups or starting the game.
            </p>
          ) : (
            <>
              <div className="flex flex-wrap gap-2 mb-3">
                <Link
                  href={`/games/${game.id}/lineup`}
                  className="inline-block text-sm bg-gray-100 hover:bg-gray-200 px-4 py-2 rounded-lg font-medium transition-colors"
                >
                  {hasLineup ? 'Edit Lineup' : 'Set Lineup'}
                </Link>
                {isCoach && (
                  <Link
                    href={`/games/${game.id}/opponent-lineup`}
                    className="inline-block text-sm bg-gray-100 hover:bg-gray-200 px-4 py-2 rounded-lg font-medium transition-colors"
                  >
                    {hasOpponentLineup ? 'Edit Opponent Lineup' : 'Set Opponent Lineup'}
                  </Link>
                )}
              </div>
              {hasLineup && (
                <StartGameForm
                  gameId={game.id}
                  allowPitchTypeLocation={teamFeatures.has(Feature.PITCH_TYPE_LOCATION)}
                  allowSprayCharts={teamFeatures.has(Feature.SPRAY_CHARTS)}
                  opponentName={opponentTrimmed}
                  opponentPitcherOptions={opponentPitcherChoices?.options ?? []}
                  opponentPitcherSelectedId={opponentPitcherChoices?.selectedId ?? null}
                  isLeagueGame={Boolean(game.league_game_id)}
                />
              )}
            </>
          )}
        </div>
      )}

      {/* ── Scoring controls (in progress) ──────────────────────── */}
      {game.status === 'in_progress' && !isImported && (
        <div className="bg-green-50 border border-green-200 rounded-xl p-5 mb-6">
          <p className="text-sm font-semibold text-green-800 mb-2">Game in progress</p>
          <div className="flex flex-wrap gap-2">
            <Link
              href={`/games/${game.id}/score`}
              className="inline-block bg-green-700 text-white text-sm font-medium px-4 py-2 rounded-lg hover:bg-green-800 transition-colors"
            >
              Continue Scoring →
            </Link>
            {isCoach && (
              <Link
                href={`/games/${game.id}/opponent-lineup`}
                className="inline-block text-sm bg-white border border-green-300 text-green-800 hover:bg-green-100 px-4 py-2 rounded-lg font-medium transition-colors"
              >
                Edit Opponent Lineup
              </Link>
            )}
          </div>
        </div>
      )}

      {/* ── Danger zone (coaches only; league games keep only what applies) ── */}
      {(canRecalculate || canReset || canCancel) && (
        <div className="mt-4 pt-6 border-t border-gray-200">
          <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-3">
            Danger Zone
          </p>
          <div className="space-y-3">
            {canRecalculate && <RecalculateScoresForm gameId={game.id} />}
            {canReset && <ResetGameForm gameId={game.id} />}
            {canCancel && (
              <div className="bg-red-50 border border-red-200 rounded-xl px-5 py-4 flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium text-red-900">Cancel this game</p>
                  <p className="text-xs text-red-600 mt-0.5">
                    Marks the game as cancelled. The record is preserved.
                  </p>
                </div>
                <CancelGameForm
                  gameId={game.id}
                  opponentName={opponentForChild}
                  currentStatus={game.status}
                />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

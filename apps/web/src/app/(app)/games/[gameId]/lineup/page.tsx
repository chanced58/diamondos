import type { JSX } from 'react';
import { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/stateless-client';
import { createServerClient } from '@/lib/supabase/server';
import { DB_TO_POSITION, getMaxBattingOrder, isScorerRole, weAreHome } from '@baseball/shared';
import { getScoringSettingsForGame } from '@/lib/game-scoring-settings';
import { authorizeLeagueGameScorer } from '@/lib/services/games/authorize';
import { LineupBuilder } from './LineupBuilder';

export const metadata: Metadata = { title: 'Set Lineup' };

export default async function LineupPage({ params }: { params: { gameId: string } }): Promise<JSX.Element | null> {
  const auth = createServerClient();
  const { data: { user } } = await auth.auth.getUser();
  if (!user) return null;

  const db = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );

  const { data: game } = await db
    .from('games')
    .select('id, team_id, opponent_name, location_type, neutral_home_team, status, tournament_id, scoring_settings_snapshot')
    .eq('id', params.gameId)
    .single();

  if (!game) notFound();

  const { data: membership } = await db
    .from('team_members')
    .select('role')
    .eq('team_id', game.team_id)
    .eq('user_id', user.id)
    .eq('is_active', true)
    .maybeSingle();

  // Coaches and scorekeepers set the lineup; league staff the home row.
  const isTeamScorer = !!membership && isScorerRole(membership.role);
  if (!isTeamScorer && !(await authorizeLeagueGameScorer(db, user.id, params.gameId))) {
    redirect(`/games/${params.gameId}`);
  }
  if (game.tournament_id && game.status !== 'scheduled') redirect(`/games/${params.gameId}/score`);

  const [playersResult, lineupResult, guestsResult, leagueSettings] = await Promise.all([
    db
      .from('players')
      .select('id, first_name, last_name, jersey_number, primary_position')
      .eq('team_id', game.team_id)
      .eq('is_active', true)
      .order('last_name'),
    db
      .from('game_lineups')
      .select('player_id, batting_order, starting_position')
      .eq('game_id', params.gameId)
      .eq('is_guest', false),
    db
      .from('game_lineups')
      .select('id, player_id, batting_order, guest_display_name, count_toward_stats, players(first_name, last_name, jersey_number)')
      .eq('game_id', params.gameId)
      .eq('is_guest', true)
      .order('batting_order', { ascending: true, nullsFirst: false }),
    getScoringSettingsForGame(db, {
      teamId: game.team_id,
      tournamentId: game.tournament_id,
      scoringSettingsSnapshot: game.scoring_settings_snapshot,
    }),
  ]);

  const maxBatters = getMaxBattingOrder(leagueSettings);
  const guests = (guestsResult.data ?? []).map((g) => {
    const p = Array.isArray(g.players) ? g.players[0] : g.players;
    const displayName =
      g.guest_display_name ??
      (p ? `${p.first_name} ${p.last_name}` : 'Guest');
    return {
      lineupId: g.id,
      playerId: g.player_id,
      battingOrder: g.batting_order,
      displayName,
      jerseyNumber: p?.jersey_number ?? null,
      countTowardStats: g.count_toward_stats,
    };
  });

  const players = (playersResult.data ?? []).map((p) => ({
    id: p.id,
    firstName: p.first_name,
    lastName: p.last_name,
    jerseyNumber: p.jersey_number,
    primaryPosition: p.primary_position ? DB_TO_POSITION[p.primary_position] ?? p.primary_position : null,
  }));

  const existingLineup = (lineupResult.data ?? []).map((l) => ({
    playerId: l.player_id,
    battingOrder: l.batting_order,
    startingPosition: l.starting_position ? DB_TO_POSITION[l.starting_position] ?? l.starting_position : null,
  }));

  const vsAt = weAreHome(game.location_type, game.neutral_home_team) ? 'vs' : '@';

  return (
    <div className="p-8 max-w-2xl">
      <Link href={`/games/${params.gameId}`} className="text-sm text-brand-700 hover:underline">
        ← Back to game
      </Link>

      <div className="mt-4 mb-8">
        <h1 className="text-2xl font-bold text-gray-900">Set Lineup</h1>
        <p className="text-gray-500 text-sm mt-1">
          {vsAt} {game.opponent_name}
        </p>
      </div>

      {players.length === 0 ? (
        <div className="text-center py-10 text-gray-400">
          <p>No players on the roster yet.</p>
          <Link
            href={`/teams/${game.team_id}/roster/new`}
            className="text-sm text-brand-700 hover:underline mt-1 inline-block"
          >
            Add players →
          </Link>
        </div>
      ) : (
        <LineupBuilder
          gameId={params.gameId}
          players={players}
          existingLineup={existingLineup}
          maxBatters={maxBatters}
          guests={guests}
          guestsAllowed={leagueSettings.guests.allowed}
          guestStatsDefault={leagueSettings.guests.countTowardStatsDefault}
        />
      )}
    </div>
  );
}

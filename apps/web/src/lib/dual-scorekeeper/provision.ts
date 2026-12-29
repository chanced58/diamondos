import type { SupabaseClient } from '@supabase/supabase-js';
import { isDualScorekeeperEnabled, weAreHome, type LeagueScoringSettings } from '@baseball/shared';
import { getLeagueSettingsForTeam } from '@/lib/league-settings';

interface CreatedGame {
  id: string;
  team_id: string;
  opponent_team_id: string | null;
  scheduled_at: string;
  time_zone?: string | null;
  location_type: string;
  neutral_home_team: string | null;
  venue_name: string | null;
  season_id: string | null;
  paired_game_id?: string | null;
}

async function teamLeagueSchedulesGames(db: SupabaseClient, teamId: string): Promise<boolean> {
  const { data, error } = await db
    .from('league_members')
    .select('leagues(schedules_games)')
    .eq('team_id', teamId)
    .eq('is_active', true)
    .limit(1)
    .maybeSingle();
  if (error) {
    console.error(`[dual-scorekeeper] schedules_games lookup failed team=${teamId}: ${error.message}`);
    return false;
  }
  const leagues = (data as { leagues: { schedules_games: boolean } | { schedules_games: boolean }[] | null } | null)?.leagues;
  const league = Array.isArray(leagues) ? leagues[0] : leagues;
  return league?.schedules_games === true;
}

/**
 * When a league has dual scorekeeper enabled and the new game's opponent is a
 * linked InningLink team, auto-create the opponent's parallel ("mirror") game
 * so their scorekeeper can score the same matchup on their own row.
 *
 * The two rows are cross-linked via paired_game_id, and each row records which
 * side it scores (scorer_side). The home team's row is canonical. This is a
 * best-effort side effect: any failure is logged and swallowed so it never
 * blocks game creation. Must be called with a service-role client because it
 * inserts a row owned by a different team.
 *
 * @returns the mirror game id when one was created, otherwise null.
 */
export async function provisionMirrorGame(
  db: SupabaseClient,
  game: CreatedGame,
  createdBy: string,
  settings?: LeagueScoringSettings,
): Promise<string | null> {
  try {
    // Already paired (e.g. re-run) — nothing to do.
    if (game.paired_game_id) return null;
    if (!game.opponent_team_id) return null;

    // A league that schedules its own games pairs them itself (league games),
    // so a team-created game there never gets an auto mirror.
    if (await teamLeagueSchedulesGames(db, game.team_id)) return null;

    const resolved = settings ?? (await getLeagueSettingsForTeam(db, game.team_id));
    if (!isDualScorekeeperEnabled(resolved)) return null;

    const originalIsHome = weAreHome(game.location_type, game.neutral_home_team);

    // The opponent must be a linked platform team for the other side to score.
    const { data: opp, error: oppErr } = await db
      .from('opponent_teams')
      .select('linked_team_id')
      .eq('id', game.opponent_team_id)
      .maybeSingle();
    if (oppErr) {
      console.error(
        `[dual-scorekeeper] opponent_teams lookup failed game=${game.id} opp=${game.opponent_team_id}: ${oppErr.message}`,
      );
      return null;
    }
    const linkedTeamId = opp?.linked_team_id ?? null;
    if (!linkedTeamId) return null;

    // Guard against duplicates: if a mirror already points back at this game.
    const { data: existing, error: existingErr } = await db
      .from('games')
      .select('id')
      .eq('paired_game_id', game.id)
      .maybeSingle();
    if (existingErr) {
      console.error(`[dual-scorekeeper] duplicate-mirror lookup failed game=${game.id}: ${existingErr.message}`);
      return null;
    }
    if (existing?.id) {
      // A prior run created the mirror but may have failed before back-linking
      // the original. Repair the (idempotent) back-link so the pairing is
      // bidirectional, then return the existing mirror.
      const { error: repairErr } = await db
        .from('games')
        .update({ paired_game_id: existing.id, scorer_side: originalIsHome ? 'home' : 'away' })
        .eq('id', game.id);
      if (repairErr) {
        console.error(
          `[dual-scorekeeper] duplicate-path back-link repair failed game=${game.id} mirror=${existing.id}: ${repairErr.message}`,
        );
      }
      return existing.id;
    }

    // Mirror the location for the opponent's perspective.
    const mirrorLocationType =
      game.location_type === 'neutral'
        ? 'neutral'
        : originalIsHome
          ? 'away'
          : 'home';
    const mirrorNeutralHomeTeam =
      game.location_type === 'neutral'
        ? game.neutral_home_team === 'opponent'
          ? 'us'
          : 'opponent'
        : null;

    // Name the mirror's opponent (= the original home team) and resolve the
    // linked team's active season for stat attribution.
    const [homeTeamRes, linkedSeasonRes] = await Promise.all([
      db.from('teams').select('name').eq('id', game.team_id).maybeSingle(),
      db
        .from('seasons')
        .select('id')
        .eq('team_id', linkedTeamId)
        .eq('is_active', true)
        .maybeSingle(),
    ]);
    if (homeTeamRes.error || linkedSeasonRes.error) {
      console.error(
        `[dual-scorekeeper] mirror metadata lookup failed game=${game.id}: ${(homeTeamRes.error ?? linkedSeasonRes.error)?.message}`,
      );
      return null;
    }
    const homeTeam = homeTeamRes.data;
    const linkedSeason = linkedSeasonRes.data;

    const { data: mirror, error: mirrorErr } = await db
      .from('games')
      .insert({
        team_id: linkedTeamId,
        opponent_name: homeTeam?.name ?? 'Opponent',
        opponent_team_id: null,
        scheduled_at: game.scheduled_at,
        time_zone: game.time_zone ?? null,
        location_type: mirrorLocationType,
        neutral_home_team: mirrorNeutralHomeTeam,
        venue_name: game.venue_name,
        season_id: linkedSeason?.id ?? null,
        paired_game_id: game.id,
        scorer_side: originalIsHome ? 'away' : 'home',
        created_by: createdBy,
      })
      .select('id')
      .single();

    if (mirrorErr || !mirror) {
      console.error(
        `[dual-scorekeeper] mirror insert failed game=${game.id}: ${mirrorErr?.message ?? 'no row'}`,
      );
      return null;
    }

    const { error: linkErr } = await db
      .from('games')
      .update({
        paired_game_id: mirror.id,
        scorer_side: originalIsHome ? 'home' : 'away',
      })
      .eq('id', game.id);

    if (linkErr) {
      console.error(
        `[dual-scorekeeper] back-link failed game=${game.id} mirror=${mirror.id}: ${linkErr.message}`,
      );
    }

    return mirror.id;
  } catch (err) {
    console.error(
      `[dual-scorekeeper] provisionMirrorGame threw game=${game.id}: ${err instanceof Error ? err.message : String(err)}`,
    );
    return null;
  }
}

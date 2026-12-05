import type { SupabaseClient } from '@supabase/supabase-js';
import { seasonFor, startLeagueSeasonInputSchema, type StartLeagueSeasonResult } from '@baseball/shared';
import { reportError } from '@/lib/errors/report-error';
import { recomputeLeagueSnapshot } from '@/lib/league-snapshot/recompute';
import { readAllPages } from '@/lib/league-snapshot/scheduled/load-inputs';
import { ensureTeamSeason } from '../league-games/ensure-team-season';
import { attachDatedGames, switchTeamSeason } from '../seasons/team-seasons';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '../result';
import { authorizeLeagueStaff } from './authorize';

type Named<T> = T | T[] | null;
const one = <T>(value: Named<T>): T | null => (Array.isArray(value) ? value[0] ?? null : value);

interface MemberTeam {
  teamId: string;
  name: string;
}

interface TeamSeason {
  id: string;
  team_id: string;
  name: string;
  is_active: boolean;
}

function failed(what: string, leagueId: string, actorUserId: string, error: unknown): ServiceResult<never> {
  console.error(`[league-seasons] ${what} failed league=${leagueId} actor=${actorUserId}:`, error);
  return serviceError('failed', 'Something went wrong. Please try again.');
}

/** Ids per `.in()` read, keeping request URLs short. */
const ID_CHUNK = 200;

/** Every row of a list read, paged past the server's row cap; `chunks` splits a long id list across reads. */
async function readAll<T>(
  read: (ids: string[], from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>,
  ids: string[] | null,
  what: string,
  leagueId: string,
): Promise<T[]> {
  const chunks = ids === null ? [[]] : Array.from({ length: Math.ceil(ids.length / ID_CHUNK) }, (_, i) => ids.slice(i * ID_CHUNK, (i + 1) * ID_CHUNK));
  const rows: T[] = [];
  for (const chunk of chunks) rows.push(...(await readAllPages<T>((from, to) => read(chunk, from, to), what, leagueId, '*')));
  return rows;
}

/** The league's active member app teams (opponent-team members have no seasons). */
async function memberTeams(db: SupabaseClient, leagueId: string): Promise<MemberTeam[]> {
  const rows = await readAll<{ team_id: string | null; teams: Named<{ name: string }> }>(
    (_ids, from, to) =>
      db.from('league_members').select('id, team_id, teams(name)').eq('league_id', leagueId).eq('is_active', true).order('id').range(from, to),
    null,
    'league_members',
    leagueId,
  );
  return rows.flatMap((row) => (row.team_id ? [{ teamId: row.team_id, name: one(row.teams)?.name ?? 'Team' }] : []));
}

/**
 * Start new season (league admins, and platform admins from their panel):
 * gives every member team the season (creating it with its fixed dates when
 * missing, taking in their dateless games) and makes it their active one,
 * except a team still playing another league's current season, then makes it
 * the league's current season and rebuilds its snapshot. Safe to run again:
 * it creates only what's missing, and a team that failed is named in the
 * result so pressing it again retries it.
 */
export async function startLeagueSeason(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<StartLeagueSeasonResult>> {
  const parsed = startLeagueSeasonInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { leagueId, term, year } = parsed.data;

  const access = await authorizeLeagueStaff(db, actorUserId, leagueId, {
    requireAdmin: true,
    allowPlatformAdmin: true,
    forbiddenMessage: 'Only league admins can start a new season.',
  });
  if (!access.ok) return access;

  const { name, startDate, endDate } = seasonFor(term, year);

  let teams: MemberTeam[];
  let seasons: TeamSeason[];
  try {
    teams = await memberTeams(db, leagueId);
    const teamIds = teams.map((team) => team.teamId);
    seasons = teamIds.length
      ? await readAll<TeamSeason>(
          (ids, from, to) => db.from('seasons').select('id, team_id, name, is_active').in('team_id', ids).order('id').range(from, to),
          teamIds,
          'seasons',
          leagueId,
        )
      : [];
  } catch (err) {
    return failed('teams and seasons read', leagueId, actorUserId, err);
  }

  const result: StartLeagueSeasonResult = { season: name, switched: [], notSwitched: [], failed: [] };
  for (const team of teams) {
    try {
      const existing = seasons.find((season) => season.team_id === team.teamId && season.name === name);
      const seasonId = existing?.id ?? (await ensureTeamSeason(db, team.teamId, name, startDate));
      // Every run, not only when the season is new: it touches only games in
      // its dates with no season, so a retry finishes what a failed run left.
      // A failure leaves the team unswitched and named, so the admin retries.
      const attached = await attachDatedGames(db, team.teamId, seasonId, startDate, endDate);
      if (attached.error) throw attached.error;

      // The switch decides the hold itself, in one transaction under the lock
      // every switch of this team takes (a coach's switch on the Seasons page
      // included), so it sees the season active at that moment.
      const switched = await switchTeamSeason(db, team.teamId, seasonId, actorUserId, leagueId);
      if (!switched.ok) throw new Error(switched.error);
      if (switched.data.heldBy) {
        result.notSwitched.push({ teamName: team.name, otherLeagueName: switched.data.heldBy });
        continue;
      }
      result.switched.push(team.name);
    } catch (err) {
      console.error(`[league-seasons] starting ${name} failed league=${leagueId} team=${team.teamId}:`, err);
      result.failed.push(team.name);
    }
  }

  const { error: updateError } = await db.from('leagues').update({ current_season: name }).eq('id', leagueId);
  if (updateError) return failed('current season update', leagueId, actorUserId, updateError);

  try {
    await recomputeLeagueSnapshot(db, leagueId, name);
  } catch (err) {
    // The season has started; the scheduled rebuild fills the snapshot in.
    console.error(`[league-seasons] snapshot rebuild failed league=${leagueId} season=${name}:`, err);
    reportError('league.snapshot', err, { details: { leagueId, season: name } });
  }

  return serviceOk(result);
}

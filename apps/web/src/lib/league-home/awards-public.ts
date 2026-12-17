import type { SupabaseClient } from '@supabase/supabase-js';
import { compareSeasonNames, type AwardRecipient } from '@baseball/shared';
import { awardPlayerLinkable, awardPlayerName } from '@/lib/league-awards/public-names';
import { reportError } from '@/lib/errors/report-error';
import { loadLeagueTeams } from './league-teams';
import { combinedOptOut, finalTarget, loadActiveMerges, mergeMapForSeason } from '@/lib/league-snapshot/player-merges';

/**
 * A league's champions and awards for the public pages: the league home's
 * Champions & Awards section and /l/[slug]/awards. Service role; names follow
 * the team page's rule (signed out: "First L.", no link for an opted-out
 * player). See LeagueAward in CLAUDE.md.
 */

export interface PublicAwardWinner {
  id: string;
  name: string;
  /** The player page to link; null for a team award, a removed player, a player with no stat line in the league, or an opted-out player signed out. */
  playerId: string | null;
  teamName: string;
  /** Set when the team has a page in the league (one of its teams, see `loadLeagueTeams`); null for historical teams and unknown ones. */
  teamId: string | null;
  note: string;
}

export interface PublicAwardSeasonBlock {
  season: string;
  champion: { teamName: string; teamId: string | null; note: string } | null;
  /** Awards with winners this season, in the league's order. */
  awards: Array<{ id: string; name: string; description: string; recipient: AwardRecipient; winners: PublicAwardWinner[] }>;
}

export interface PublicLeagueAwards {
  /** Only seasons with a champion or a winner, newest first. */
  seasons: PublicAwardSeasonBlock[];
  /** The league's own awards, in order (no champion). */
  awards: Array<{ id: string; name: string; description: string; recipient: AwardRecipient }>;
}

const PAGE_SIZE = 1000;
const ID_CHUNK = 200;

type AwardRow = {
  id: string;
  name: string;
  description: string;
  recipient: AwardRecipient;
  is_champion: boolean;
  sort_order: number;
  created_at: string;
};
type WinnerRow = {
  id: string;
  award_id: string;
  season: string;
  player_id: string | null;
  player_name: string;
  team_id: string | null;
  opponent_team_id: string | null;
  team_name: string;
  note: string;
  created_at: string;
};

function fail(leagueId: string, what: string, error: { message?: string }): never {
  throw new Error(`[league-awards] ${what} failed league=${leagueId}: ${error.message ?? 'unknown error'}`);
}

async function readByIds<T>(
  db: SupabaseClient,
  leagueId: string,
  table: string,
  columns: string,
  key: string,
  ids: string[],
  options: { inLeague?: boolean; leagueOwned?: boolean } = {},
): Promise<T[]> {
  const rows: T[] = [];
  for (let i = 0; i < ids.length; i += ID_CHUNK) {
    let query = db.from(table).select(columns).in(key, ids.slice(i, i + ID_CHUNK));
    if (options.inLeague) query = query.eq('league_id', leagueId);
    if (options.leagueOwned) query = query.is('linked_team_id', null).eq('is_historical', false);
    const { data, error } = await query;
    if (error) fail(leagueId, `${table} read`, error);
    rows.push(...((data ?? []) as T[]));
  }
  return rows;
}

interface TeamPages {
  has(teamId: string, season: string): boolean;
}

/**
 * Which winner teams have a team page: the league's teams per `loadLeagueTeams` (the rule the team
 * route applies), whatever the season. If that read fails it is reported and each team links only
 * for a season it has a standings or team-stat row in (league-owned: not historical or roster records).
 */
async function loadTeamPages(
  db: SupabaseClient,
  leagueId: string,
  teamIds: string[],
  opponentIds: string[],
): Promise<TeamPages> {
  try {
    const leagueTeams = await loadLeagueTeams(db as Parameters<typeof loadLeagueTeams>[0], leagueId);
    const ids = new Set(leagueTeams.map((t) => t.id));
    return { has: (teamId) => ids.has(teamId) };
  } catch (error) {
    reportError('league.teams', error, { details: { leagueId, step: 'loadLeagueAwardsPublic' } });
  }
  const [standingRows, teamStatRows, ownedRows, oppStandingRows, oppStatRows] = await Promise.all([
    readByIds<{ team_id: string; season: string }>(
      db, leagueId, 'league_standings_snapshot', 'team_id, season', 'team_id', teamIds, { inLeague: true },
    ),
    readByIds<{ team_id: string; season: string }>(
      db, leagueId, 'league_team_stat_snapshot', 'team_id, season', 'team_id', teamIds, { inLeague: true },
    ),
    readByIds<{ id: string }>(
      db, leagueId, 'opponent_teams', 'id', 'id', opponentIds, { inLeague: true, leagueOwned: true },
    ),
    readByIds<{ opponent_team_id: string; season: string }>(
      db, leagueId, 'league_standings_snapshot', 'opponent_team_id, season', 'opponent_team_id', opponentIds, { inLeague: true },
    ),
    readByIds<{ opponent_team_id: string; season: string }>(
      db, leagueId, 'league_team_stat_snapshot', 'opponent_team_id, season', 'opponent_team_id', opponentIds, { inLeague: true },
    ),
  ]);
  const teamSeasons = new Set([...standingRows, ...teamStatRows].map((r) => `${r.team_id}|${r.season}`));
  const ownedIds = new Set(ownedRows.map((r) => r.id));
  const ownedSeasons = new Set([...oppStandingRows, ...oppStatRows].map((r) => `${r.opponent_team_id}|${r.season}`));
  return {
    has: (teamId, season) =>
      teamSeasons.has(`${teamId}|${season}`) || (ownedIds.has(teamId) && ownedSeasons.has(`${teamId}|${season}`)),
  };
}

/** Every champion and award winner of a league, grouped by season. Throws with the league id on a read error. */
export async function loadLeagueAwardsPublic(
  db: SupabaseClient,
  leagueId: string,
  isAuthed: boolean,
): Promise<PublicLeagueAwards> {
  const { data: awardData, error: awardError } = await db
    .from('league_awards')
    .select('id, name, description, recipient, is_champion, sort_order, created_at')
    .eq('league_id', leagueId);
  if (awardError) fail(leagueId, 'awards read', awardError);

  const winnerRows: WinnerRow[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await db
      .from('league_award_winners')
      .select('id, award_id, season, player_id, player_name, team_id, opponent_team_id, team_name, note, created_at')
      .eq('league_id', leagueId)
      .order('created_at')
      .order('id')
      .range(from, from + PAGE_SIZE - 1);
    if (error) fail(leagueId, 'winners read', error);
    const page = (data ?? []) as WinnerRow[];
    winnerRows.push(...page);
    if (page.length < PAGE_SIZE) break;
  }
  winnerRows.sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));

  const awardRows = ((awardData ?? []) as AwardRow[]).sort(
    (a, b) => a.sort_order - b.sort_order || a.created_at.localeCompare(b.created_at),
  );
  const championId = awardRows.find((a) => a.is_champion)?.id;
  const custom = awardRows.filter((a) => !a.is_champion);
  const awards = custom.map((a) => ({ id: a.id, name: a.name, description: a.description, recipient: a.recipient }));
  if (winnerRows.length === 0) return { seasons: [], awards };

  // A player combined into another for a season shows as the kept player.
  const merges = winnerRows.some((w) => w.player_id) ? await loadActiveMerges(db, leagueId) : [];
  const shownPlayer = new Map<string, string>();
  for (const w of winnerRows) {
    if (w.player_id) shownPlayer.set(w.id, finalTarget(merges, w.player_id, w.season));
  }
  const playerIds = [...new Set(shownPlayer.values())];
  // Opt-outs of every record that could be combined into a shown player, as the snapshot reads them.
  const optOutIds = [
    ...new Set([
      ...playerIds,
      ...winnerRows.flatMap((w) => (w.player_id ? [w.player_id] : [])),
      ...merges.map((m) => m.sourcePlayerId),
    ]),
  ];
  const teamIds = [...new Set(winnerRows.flatMap((w) => (w.team_id ? [w.team_id] : [])))];
  const opponentIds = [...new Set(winnerRows.flatMap((w) => (w.opponent_team_id ? [w.opponent_team_id] : [])))];

  const [players, optOuts, playerLines, teams, opponents, teamPages] = await Promise.all([
    readByIds<{ id: string; first_name: string | null; last_name: string | null }>(
      db, leagueId, 'players', 'id, first_name, last_name', 'id', playerIds,
    ),
    readByIds<{ player_id: string; public_opt_out: boolean | null }>(
      db, leagueId, 'league_players', 'player_id, public_opt_out', 'player_id', optOutIds,
      { inLeague: true },
    ),
    // A player page exists only for a player with a stat line in this league.
    readByIds<{ player_id: string; public_opt_out: boolean | null }>(
      db, leagueId, 'league_player_stat_snapshot', 'player_id, public_opt_out', 'player_id', playerIds,
      { inLeague: true },
    ),
    readByIds<{ id: string; name: string }>(db, leagueId, 'teams', 'id, name', 'id', teamIds),
    readByIds<{ id: string; name: string }>(db, leagueId, 'opponent_teams', 'id, name', 'id', opponentIds),
    loadTeamPages(db, leagueId, teamIds, opponentIds),
  ]);
  const playerById = new Map(players.map((p) => [p.id, p]));
  const optOut = new Map(optOuts.map((r) => [r.player_id, !!r.public_opt_out]));
  const hasPlayerPage = new Set(playerLines.filter((r) => isAuthed || !r.public_opt_out).map((r) => r.player_id));
  const teamName = new Map(teams.map((t) => [t.id, t.name]));
  const opponentName = new Map(opponents.map((t) => [t.id, t.name]));

  const teamOf = (w: WinnerRow) => {
    if (w.team_id && teamName.has(w.team_id)) {
      const linked = teamPages.has(w.team_id, w.season);
      return { teamName: teamName.get(w.team_id)!, teamId: linked ? w.team_id : null };
    }
    if (w.opponent_team_id && opponentName.has(w.opponent_team_id)) {
      const linked = teamPages.has(w.opponent_team_id, w.season);
      return { teamName: opponentName.get(w.opponent_team_id)!, teamId: linked ? w.opponent_team_id : null };
    }
    return { teamName: w.team_name, teamId: null };
  };

  const optOutsBySeason = new Map<string, Map<string, boolean>>();
  const isOptedOut = (playerId: string, season: string): boolean => {
    let flags = optOutsBySeason.get(season);
    if (!flags) {
      flags = combinedOptOut(optOut, mergeMapForSeason(merges, season));
      optOutsBySeason.set(season, flags);
    }
    return flags.get(playerId) === true;
  };

  const toWinner = (w: WinnerRow): PublicAwardWinner => {
    const team = teamOf(w);
    const shownId = shownPlayer.get(w.id) ?? null;
    const player = shownId ? playerById.get(shownId) : undefined;
    if (!w.player_id && !w.player_name) {
      return { id: w.id, name: team.teamName, playerId: null, teamName: team.teamName, teamId: team.teamId, note: w.note };
    }
    const name = awardPlayerName(
      { firstName: player?.first_name ?? null, lastName: player?.last_name ?? null, copiedName: w.player_name },
      isAuthed,
    );
    const linkable = awardPlayerLinkable(
      {
        playerId: player && shownId && hasPlayerPage.has(shownId) ? shownId : null,
        optedOut: !!shownId && (isOptedOut(shownId, w.season) || (!!w.player_id && optOut.get(w.player_id) === true)),
      },
      isAuthed,
    );
    return { id: w.id, name, playerId: linkable ? shownId : null, teamName: team.teamName, teamId: team.teamId, note: w.note };
  };

  const seasonNames = [...new Set(winnerRows.map((w) => w.season))].sort(compareSeasonNames);
  const seasons = seasonNames.map((season): PublicAwardSeasonBlock => {
    const inSeason = winnerRows.filter((w) => w.season === season);
    const championRow = inSeason.find((w) => w.award_id === championId);
    return {
      season,
      champion: championRow ? { ...teamOf(championRow), note: championRow.note } : null,
      awards: custom
        .map((a) => ({
          id: a.id,
          name: a.name,
          description: a.description,
          recipient: a.recipient,
          winners: inSeason.filter((w) => w.award_id === a.id).map(toWinner),
        }))
        .filter((a) => a.winners.length > 0),
    };
  });
  return { seasons: seasons.filter((s) => s.champion || s.awards.length > 0), awards };
}


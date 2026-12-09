import type { SupabaseClient } from '@supabase/supabase-js';
import { compareSeasonNames, type AwardRecipient } from '@baseball/shared';
import { awardPlayerLinkable, awardPlayerName } from '@/lib/league-awards/public-names';
import { finalTarget, loadActiveMerges } from '@/lib/league-snapshot/player-merges';

/**
 * A league's champions and awards for the public pages: the league home's
 * Champions & Awards section and /l/[slug]/awards. Service role; names follow
 * the team page's rule (signed out: "First L.", no link for an opted-out
 * player). See LeagueAward in CLAUDE.md.
 */

export interface PublicAwardWinner {
  id: string;
  name: string;
  /** The player page to link; null for a team award, a removed player, or an opted-out player signed out. */
  playerId: string | null;
  teamName: string;
  /** Set for an app team that still exists (its team page); null otherwise. */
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
  options: { inLeague?: boolean } = {},
): Promise<T[]> {
  const rows: T[] = [];
  for (let i = 0; i < ids.length; i += ID_CHUNK) {
    const query = db.from(table).select(columns).in(key, ids.slice(i, i + ID_CHUNK));
    const { data, error } = await (options.inLeague ? query.eq('league_id', leagueId) : query);
    if (error) fail(leagueId, `${table} read`, error);
    rows.push(...((data ?? []) as T[]));
  }
  return rows;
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
  // A combined line is opted out when either record opted out, as the snapshot treats it.
  const optOutIds = [...new Set([...playerIds, ...winnerRows.flatMap((w) => (w.player_id ? [w.player_id] : []))])];
  const teamIds = [...new Set(winnerRows.flatMap((w) => (w.team_id ? [w.team_id] : [])))];
  const opponentIds = [...new Set(winnerRows.flatMap((w) => (w.opponent_team_id ? [w.opponent_team_id] : [])))];

  const [players, optOuts, teams, opponents] = await Promise.all([
    readByIds<{ id: string; first_name: string | null; last_name: string | null }>(
      db, leagueId, 'players', 'id, first_name, last_name', 'id', playerIds,
    ),
    readByIds<{ player_id: string; public_opt_out: boolean | null }>(
      db, leagueId, 'league_players', 'player_id, public_opt_out', 'player_id', optOutIds,
      { inLeague: true },
    ),
    readByIds<{ id: string; name: string }>(db, leagueId, 'teams', 'id, name', 'id', teamIds),
    readByIds<{ id: string; name: string }>(db, leagueId, 'opponent_teams', 'id, name', 'id', opponentIds),
  ]);
  const playerById = new Map(players.map((p) => [p.id, p]));
  const optedOut = new Set(optOuts.filter((r) => r.public_opt_out).map((r) => r.player_id));
  const teamName = new Map(teams.map((t) => [t.id, t.name]));
  const opponentName = new Map(opponents.map((t) => [t.id, t.name]));

  const teamOf = (w: WinnerRow) => {
    if (w.team_id && teamName.has(w.team_id)) return { teamName: teamName.get(w.team_id)!, teamId: w.team_id };
    if (w.opponent_team_id && opponentName.has(w.opponent_team_id)) {
      return { teamName: opponentName.get(w.opponent_team_id)!, teamId: null };
    }
    return { teamName: w.team_name, teamId: null };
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
        playerId: player ? shownId : null,
        optedOut: (!!shownId && optedOut.has(shownId)) || (!!w.player_id && optedOut.has(w.player_id)),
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


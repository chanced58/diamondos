import 'server-only';
import type { Database } from '@baseball/database';
import { createClient } from '@supabase/supabase-js';
import {
  publicDisplayName,
  memberDisplayName,
  mergeWithThemeDefaults,
} from '@baseball/shared';
import {
  resolveVisibility,
  type StandingRow,
  type ActiveTeamRef,
} from '../league-home/load';
import { computeTeamRank, compareStandings } from '../league-home/team-load';
import { enabledSections, qualifierBasisFor } from '../league-home/league-context';
import { loadSeasonView, type SeasonOption, type SeasonView } from '../league-home/season-view';
import { BATTING_COLUMNS, PITCHING_COLUMNS } from './columns';
import { computeRankTable, type RankablePlayer, type StatsPlayer, type RankTable } from './ranks';
import { fetchAllPlayerSnapshots } from '../league-home/player-snapshots';
import { leagueOwnedIdSet, linkableTeamId, loadLeagueTeams } from '../league-home/league-teams';
import { reportError } from '@/lib/errors/report-error';

export { PLAYER_SNAPSHOT_PAGE } from '../league-home/player-snapshots';

export type PlayerSnapshotRow = Database['public']['Tables']['league_player_stat_snapshot']['Row'];
export type TeamSnapshotRow = Database['public']['Tables']['league_team_stat_snapshot']['Row'];

export interface StatsTeam {
  teamId: string;
  name: string;
  wins: number;
  losses: number;
  ties: number;
  winPct: number;
  /** The team has a page to link: an app team or a league-owned team, never a historical one. */
  hasTeamPage: boolean;
  rank: number | null;
  stats: unknown;
}

export interface MyPlayer {
  playerId: string;
  name: string;
  teamName: string;
}

export type LeagueStatsData =
  | { notFound: true }
  | { blocked: true; league: { name: string } }
  | {
      ok: true;
      slug: string;
      league: { id: string; name: string };
      theme: ReturnType<typeof mergeWithThemeDefaults>;
      season: string;
      seasons: string[];
      seasonOptions: SeasonOption[];
      /** Set when the current season is shown before anything is in it. */
      notStarted: SeasonView['notStarted'];
      rankingEnabled: boolean;
      standingsRankEnabled: boolean;
      players: StatsPlayer[];
      ranks: { batting: RankTable; pitching: RankTable } | null;
      teams: StatsTeam[];
      myPlayers: MyPlayer[];
      /** Coach view: the active team, tinted on the Teams tab. Null for public and player/parent viewers. */
      ourTeamId: string | null;
    };

export interface AssembleInput {
  slug: string;
  league: { id: string; name: string; level: string | null; home_theme: unknown; leader_config: unknown };
  season: string;
  seasonOptions: SeasonOption[];
  notStarted?: SeasonView['notStarted'];
  /** The season is shown from imported history: its teams are mostly historical ones. */
  imported?: boolean;
  isAuthed: boolean;
  standings: StandingRow[];
  playerSnap: PlayerSnapshotRow[];
  teamSnap: TeamSnapshotRow[];
  myPlayerIds: Set<string>;
  activeTeam: ActiveTeamRef | null;
  /** Ids of the league's league-owned teams (they have team pages); none when omitted. */
  leagueOwnedIds?: ReadonlySet<string>;
}

/** The viewer's own players first, then their children's; deduped; only ids in this league's snapshot. */
export function resolveMyPlayerIds(
  ownPlayerIds: string[],
  childPlayerIds: string[],
  snapshotPlayerIds: Set<string>,
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of [...ownPlayerIds, ...childPlayerIds]) {
    if (!snapshotPlayerIds.has(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/**
 * Pure assembly of the league stats payload. Everything returned is serialized to
 * the browser, so opted-out rows are dropped for public viewers BEFORE any ranking
 * or name/card derivation — nothing downstream can see them.
 */
export function assembleLeagueStats(input: AssembleInput): Extract<LeagueStatsData, { ok: true }> {
  const { slug, league, season, seasonOptions, isAuthed, standings, playerSnap, teamSnap, myPlayerIds, activeTeam } = input;
  const leagueOwnedIds = input.leagueOwnedIds ?? new Set<string>();
  const seasons = seasonOptions.map((option) => option.season);

  const theme = mergeWithThemeDefaults(league.home_theme);
  const sections = enabledSections(theme);
  const rankingEnabled = sections.has('leaders');
  const standingsRankEnabled = sections.has('standings');

  const platformStandings = standings.filter((r): r is StandingRow & { team_id: string } => Boolean(r.team_id));
  // An imported season's historical teams hold their own records, so they count toward games played.
  // Built from every player row, opted-out ones included, so public viewers get the same bars.
  const { minsFor } = qualifierBasisFor({
    gameStandings: input.imported ? standings : platformStandings,
    allStandings: standings,
    players: playerSnap,
    leaderConfigRaw: league.leader_config,
    level: league.level,
  });

  const visible = playerSnap.filter((r) => isAuthed || !r.public_opt_out);
  const markOurTeam = isAuthed && myPlayerIds.size === 0 && !!activeTeam;
  const nameOf = (r: PlayerSnapshotRow) =>
    isAuthed
      ? memberDisplayName({ firstName: r.first_name, lastName: r.last_name })
      : publicDisplayName({ firstName: r.first_name, lastName: r.last_name });

  const rankable: RankablePlayer[] = visible.map((r) => {
    const mine = myPlayerIds.has(r.player_id);
    return {
      playerId: r.player_id,
      name: nameOf(r),
      teamId: r.team_id ?? r.opponent_team_id ?? r.team_name,
      hasTeamPage: linkableTeamId(r, leagueOwnedIds) !== null,
      teamName: r.team_name,
      pa: r.plate_appearances,
      ipOuts: r.innings_pitched_outs,
      ...minsFor(r),
      stats: r.stats,
      mine,
      ourTeam: !mine && markOurTeam && r.team_id === activeTeam!.id,
    };
  });

  const ranks = rankingEnabled
    ? {
        batting: computeRankTable(rankable, BATTING_COLUMNS, 'batting'),
        pitching: computeRankTable(rankable, PITCHING_COLUMNS, 'pitching'),
      }
    : null;
  // Ranks are settled; only the viewer's own players keep their exact minimums
  // (the "Needs N more" hint), since a cutoff an opted-out player sets would
  // otherwise give away that player's PA or outs.
  const players: StatsPlayer[] = rankable.map(({ paMin, ipOutsMin, ...p }) =>
    p.mine ? { ...p, paMin, ipOutsMin } : p,
  );

  const teamStatsById = new Map(teamSnap.map((t) => [t.team_id ?? t.opponent_team_id, t.stats]));
  // Teams with a page: app teams and league-owned teams (historical teams and opponent aggregates stay out).
  const teamRows = standings
    .filter((r) => linkableTeamId(r, leagueOwnedIds) !== null)
    .map((r) => ({ ...r, linkId: linkableTeamId(r, leagueOwnedIds)! }));
  const teams: StatsTeam[] = [...teamRows]
    .sort(compareStandings)
    .map((s) => ({
      teamId: s.linkId,
      hasTeamPage: true,
      name: s.team_name,
      wins: s.wins,
      losses: s.losses,
      ties: s.ties,
      winPct: s.win_pct,
      rank: standingsRankEnabled ? computeTeamRank(teamRows, s.linkId).rank : null,
      stats: teamStatsById.get(s.linkId) ?? {},
    }));

  const byId = new Map(players.map((p) => [p.playerId, p]));
  const myPlayers: MyPlayer[] = [];
  for (const id of myPlayerIds) {
    const p = byId.get(id);
    if (p) myPlayers.push({ playerId: p.playerId, name: p.name, teamName: p.teamName });
  }

  return {
    ok: true,
    slug,
    league: { id: league.id, name: league.name },
    theme,
    season,
    seasons,
    seasonOptions,
    notStarted: input.notStarted ?? null,
    rankingEnabled,
    standingsRankEnabled,
    players,
    ranks,
    teams,
    myPlayers,
    ourTeamId: markOurTeam ? activeTeam!.id : null,
  };
}

export async function getLeagueStatsData(
  slug: string,
  viewer: { userId: string | null; activeTeam: ActiveTeamRef | null },
  seasonParam?: string,
): Promise<LeagueStatsData> {
  const db = createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const isAuthed = viewer.userId !== null;

  const { data: league, error: leagueErr } = await db
    .from('leagues')
    .select('*')
    .eq('slug', slug)
    .maybeSingle();
  if (leagueErr) {
    console.error(`[league-stats] league lookup failed slug=${slug}: ${leagueErr.message}`);
    throw new Error('Failed to load league. Please try again.');
  }
  if (!league) return { notFound: true };
  if (resolveVisibility(league.visibility, isAuthed) === 'blocked') {
    return { blocked: true, league: { name: league.name } };
  }

  let seasonView;
  try {
    seasonView = await loadSeasonView(db, league.id, league.current_season, seasonParam);
  } catch (err) {
    // An empty list here would silently pick the wrong season; fail like the snapshot reads.
    console.error(`[league-stats] season lookup failed league=${league.id}: ${err instanceof Error ? err.message : String(err)}`);
    throw new Error('Failed to load league data. Please try again.');
  }
  const { season, source } = seasonView;

  const [
    { data: standings, error: standingsErr },
    { data: playerSnap, error: playerErr },
    { data: teamSnap, error: teamErr },
  ] = await Promise.all([
    db.from('league_standings_snapshot').select('*').eq('league_id', league.id).eq('season', season).eq('source', source),
    fetchAllPlayerSnapshots(db, league.id, season, source),
    db.from('league_team_stat_snapshot').select('*').eq('league_id', league.id).eq('season', season).eq('source', source),
  ]);
  const snapErr = standingsErr || playerErr || teamErr;
  if (snapErr) {
    console.error(`[league-stats] snapshot read failed league=${league.id} season=${season}: ${snapErr.message}`);
    throw new Error('Failed to load league data. Please try again.');
  }

  // League-owned teams have pages like app teams; a failed read just leaves them unlinked.
  let leagueOwnedIds = new Set<string>();
  try {
    leagueOwnedIds = leagueOwnedIdSet(await loadLeagueTeams(db, league.id));
  } catch (error) {
    reportError('league.teams', error, { details: { leagueId: league.id, step: 'getLeagueStatsData' } });
  }

  const snapshotPlayerIds = new Set((playerSnap ?? []).map((r) => r.player_id));
  let myPlayerIds: string[] = [];
  if (viewer.userId) {
    const [{ data: own, error: ownErr }, { data: children, error: childErr }] = await Promise.all([
      db.from('players').select('id').eq('user_id', viewer.userId),
      db.from('parent_player_links').select('player_id').eq('parent_user_id', viewer.userId),
    ]);
    // Secondary: degrade to "no card" rather than failing the page.
    if (ownErr || childErr) {
      console.error(
        `[league-stats] viewer player lookup failed league=${league.id}: ${(ownErr ?? childErr)!.message}`,
      );
    }
    myPlayerIds = resolveMyPlayerIds(
      (ownErr ? [] : own ?? []).map((r) => r.id),
      (childErr ? [] : children ?? []).map((r) => r.player_id),
      snapshotPlayerIds,
    );
  }

  return assembleLeagueStats({
    slug,
    league,
    season,
    seasonOptions: seasonView.options,
    notStarted: seasonView.notStarted,
    imported: source === 'import',
    isAuthed,
    standings: standings ?? [],
    playerSnap: playerSnap ?? [],
    teamSnap: teamSnap ?? [],
    myPlayerIds: new Set(myPlayerIds),
    activeTeam: isAuthed ? viewer.activeTeam : null,
    leagueOwnedIds,
  });
}

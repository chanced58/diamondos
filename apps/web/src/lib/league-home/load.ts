import type { Database } from '@baseball/database';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/stateless-client';
import {
  buildLeaderboard,
  getStatDef,
  publicDisplayName,
  memberDisplayName,
  mergeWithThemeDefaults,
  formatDate,
  weAreHome,
  type LeaderRow,
  type RankedLeaderRow,
  type StatDef,
  type StatGroup,
  type StatKey,
} from '@baseball/shared';
import {
  groupStandingsByDivision,
  type StandingsDivisionGroup,
} from './standings-divisions';
import { getStatValue, isOptionalStat, lineRecordsStat, readStatValue } from './stat-value';
import { qualifierBasisFor, type QualifierMins } from './league-context';
import { fetchAllPlayerSnapshots } from './player-snapshots';
import { loadSeasonView, type SeasonOption, type SeasonView } from './season-view';
import { compareStandings } from './standings-order';
import { loadLeaguePromotions, type LeaguePromotionBlocks } from './promotions';
import { loadOpenRegistrationBanner } from '@/lib/services/registration/open-banner';
import { loadLeagueOrganizationLink, type LeagueOrganizationLink } from './organization-link';
import { loadLeagueAwardsPublic, type PublicAwardSeasonBlock } from './awards-public';
import { pickSectionSeason } from '../league-awards/seasons';
import {
  leagueOwnedIdSet,
  linkableTeamId,
  loadLeagueTeams,
  teamsForSeason,
  type LeagueTeam,
} from './league-teams';
import { reportError } from '@/lib/errors/report-error';

export { getStatValue } from './stat-value';

/** A standings snapshot row as read for the public league page. */
export interface StandingRow {
  team_id: string | null;
  opponent_team_id: string | null;
  division_id: string | null;
  team_name: string;
  wins: number;
  losses: number;
  ties: number;
  win_pct: number;
  runs_for: number;
  runs_against: number;
  /** Current streak, "W3" / "L1" / "T1"; '' (or null on old rows) before the first game. */
  streak?: string | null;
}

/** A completed league game summarized from the home team's perspective. */
export interface RecentGame {
  id: string;
  team: string;
  team_id: string;
  opponent: string | null;
  /** The opponent's team id, set only when it is a league-owned team with a page. */
  opponent_team_id?: string | null;
  ourScore: number;
  theirScore: number;
  result: 'W' | 'L' | 'T';
}

/** One league game on the public home page: both teams named, runs once it is completed. */
export interface LeagueGameItem {
  id: string;
  homeTeamId: string;
  homeName: string;
  awayTeamId: string;
  awayName: string;
  homeRuns?: number;
  awayRuns?: number;
  scheduledAt: string;
  timeZone: string | null;
}

/** Recent and upcoming league games of the selected season, for leagues that schedule their own games. */
export interface LeagueGamesAround {
  recent: LeagueGameItem[];
  upcoming: LeagueGameItem[];
}

export function resolveVisibility(visibility: string, isAuthed: boolean): 'ok' | 'blocked' {
  if (visibility === 'signed_in' && !isAuthed) return 'blocked';
  return 'ok';
}

const NO_TEAM_IDS: ReadonlySet<string> = new Set();

type PlayerSnapshot = Database['public']['Tables']['league_player_stat_snapshot']['Row'];

export type TeamPlayerSnapshot = Pick<PlayerSnapshot,
  'player_id' | 'first_name' | 'last_name' | 'public_opt_out' | 'stats' |
  'plate_appearances' | 'innings_pitched_outs'
>;

type LeaderPlayerSnapshot = TeamPlayerSnapshot & Pick<PlayerSnapshot, 'team_id' | 'opponent_team_id' | 'team_name'>;

/**
 * Map player snapshot rows to leaderboard rows, masking names + honoring opt-out for
 * public viewers. `minsFor` gives each player's own qualifying minimum (from
 * `qualifierBasisFor`, built from every row so opt-outs don't move the cutoff).
 */
export function toLeaderRows(
  snap: LeaderPlayerSnapshot[],
  statKey: StatKey,
  isAuthed: boolean,
  minsFor: (row: Pick<PlayerSnapshot, 'team_id' | 'opponent_team_id'>) => QualifierMins,
  leagueOwnedIds: ReadonlySet<string> = NO_TEAM_IDS,
): LeaderRow[] {
  const def = getStatDef(statKey);
  return snap
    .filter((r) => isAuthed || !r.public_opt_out)
    .flatMap((r) => {
      // A line that doesn't record the stat (or has none, K/BB without walks) isn't on the board.
      const value = readStatValue(r.stats, def.field);
      return value === null ? [] : [{ row: r, value }];
    })
    .map(({ row: r, value }) => ({
      id: r.player_id,
      name: isAuthed
        ? memberDisplayName({ firstName: r.first_name, lastName: r.last_name })
        : publicDisplayName({ firstName: r.first_name, lastName: r.last_name }),
      teamName: r.team_name,
      // A historical (imported) team has no team page, so no link.
      teamId: linkableTeamId(r, leagueOwnedIds) ?? undefined,
      value,
      qualifierValue: def.qualifier === 'ip' ? r.innings_pitched_outs : r.plate_appearances,
      qualifierMin: qualifierMinFor(def, minsFor(r)),
      activity: activityFor(def, r, value),
    }));
}

/**
 * The playing time that puts a line on a board: IP outs for pitching stats, PA
 * otherwise. On a counting board a recorded value counts too, so a pinch runner's
 * steal (no PA) or an imported pitcher's wins without innings still rank.
 */
function activityFor(
  def: Pick<StatDef, 'group' | 'isRate'>,
  r: Pick<PlayerSnapshot, 'plate_appearances' | 'innings_pitched_outs'>,
  value: number,
): number {
  const playingTime = def.group === 'pitching' ? r.innings_pitched_outs : r.plate_appearances;
  return def.isRate ? playingTime : Math.max(playingTime, value);
}

/**
 * Whether a player board has anything to rank this season: a stat resting on a
 * count only some sources record (W, SB, XBH, IP, K/BB) is hidden when no line
 * has it, rather than shown empty all season.
 */
export function boardIsRecorded(def: Pick<StatDef, 'subject' | 'field'>, snap: Array<Pick<PlayerSnapshot, 'stats'>>): boolean {
  if (def.subject === 'team' || !isOptionalStat(def.field)) return true;
  return snap.some((r) => lineRecordsStat(r.stats, def.field));
}

function qualifierMinFor(def: StatDef, mins: QualifierMins): number {
  if (def.qualifier === 'ip') return mins.ipOutsMin;
  if (def.qualifier === 'pa') return mins.paMin;
  return 0;
}

/** Raw `games` row fields needed to summarize a completed game from our side. */
export interface RawRecentGame {
  id: string;
  opponent_name: string | null;
  home_score: number;
  away_score: number;
  location_type: string;
  neutral_home_team?: string | null;
  opponent_team_id?: string | null;
}

/** Summarize a completed game from the home team's perspective (W/L/T + our/their score). */
export function mapRecentGame(
  g: RawRecentGame,
  teamName: string,
  teamId: string,
  leagueOwnedIds: ReadonlySet<string> = NO_TEAM_IDS,
): RecentGame {
  const isHome = weAreHome(g.location_type, g.neutral_home_team);
  const ourScore = isHome ? g.home_score : g.away_score;
  const theirScore = isHome ? g.away_score : g.home_score;
  const result: 'W' | 'L' | 'T' = ourScore > theirScore ? 'W' : ourScore < theirScore ? 'L' : 'T';
  const opponentTeamId = linkableTeamId({ team_id: null, opponent_team_id: g.opponent_team_id ?? null }, leagueOwnedIds);
  return {
    id: g.id,
    team: teamName,
    team_id: teamId,
    opponent: g.opponent_name,
    ...(opponentTeamId ? { opponent_team_id: opponentTeamId } : {}),
    ourScore,
    theirScore,
    result,
  };
}

/** An upcoming game: the one-line `label`, plus the opponent for linking. */
export interface UpcomingGame {
  id: string;
  label: string;
  team?: string;
  opponent?: string;
  /** Set only for a league-owned opponent, which has a team page. */
  opponent_team_id?: string;
  /** The formatted date the label ends with. */
  when?: string;
}

interface RawUpcomingGame {
  id: string;
  opponent_name: string | null;
  opponent_team_id?: string | null;
  scheduled_at: string;
  time_zone: string | null;
}

/** An upcoming game for the home page, linking only a league-owned opponent. */
export function mapUpcomingGame(
  g: RawUpcomingGame,
  teamName: string,
  leagueOwnedIds: ReadonlySet<string> = NO_TEAM_IDS,
): UpcomingGame {
  const opponentName = g.opponent_name ?? 'Opponent';
  const when = formatDate(g.scheduled_at, g.time_zone);
  const opponentTeamId = linkableTeamId({ team_id: null, opponent_team_id: g.opponent_team_id ?? null }, leagueOwnedIds);
  return {
    id: g.id,
    label: `${teamName} vs ${opponentName} — ${when}`,
    team: teamName,
    opponent: opponentName,
    ...(opponentTeamId ? { opponent_team_id: opponentTeamId } : {}),
    when,
  };
}

/**
 * Whether a leaderboard row belongs to the viewer's active team. Team boards
 * match on id; player boards match on (case/whitespace-folded) team name. A null
 * ref (public/unauthed viewer) never matches.
 */
export function isOursRow(
  def: Pick<StatDef, 'subject'>,
  row: { id: string; teamName?: string },
  ref: ActiveTeamRef | null,
): boolean {
  if (!ref) return false;
  if (def.subject === 'team') return row.id === ref.id;
  const refName = ref.name?.trim().toLowerCase();
  return !!row.teamName && !!refName && row.teamName.trim().toLowerCase() === refName;
}

/** Bucket already-built boards into their leaderboard tabs by `StatDef.group`. */
export function groupBoardsByCategory(boards: LeaderBoardResult[]): Record<StatGroup, LeaderBoardResult[]> {
  return boards.reduce(
    (acc, b) => {
      acc[b.def.group].push(b);
      return acc;
    },
    { batting: [], pitching: [], team: [], special: [] } as Record<StatGroup, LeaderBoardResult[]>,
  );
}

// Curated default boards, in display order. Each board is routed to a tab by its
// StatDef.group, so this list controls *which* stats appear (and their order)
// while the catalog's `group` field decides the tab. Typed as StatKey[] so an
// unknown/renamed catalog key fails at compile time. League custom boards always
// render under `special`.
const DEFAULT_BOARD_KEYS: StatKey[] = [
  // batting
  'avg', 'obp', 'ops', 'homeRuns', 'extraBaseHits', 'rbi', 'hits', 'runs', 'stolenBases',
  // pitching
  'era', 'whip', 'strikeoutsP', 'inningsPitched', 'strikeoutWalkRatio', 'wins',
  // team
  'teamAvg', 'teamEra', 'runsScored', 'runDiff',
  // special
  'qabPct', 'hardHitPct', 'doubles',
];

/** A ranked row enriched for rendering: viewer-team marker + prior-period rank. */
export interface LeaderHomeRow extends RankedLeaderRow {
  /** true when this row belongs to the authenticated viewer's active team */
  ours: boolean;
  /** rank in the previous period (for ▲/▼ deltas); null when unavailable — never fabricated */
  prevRank: number | null;
}

export interface LeaderBoardResult {
  def: StatDef;
  label: string;
  rows: LeaderHomeRow[];
}

/** Active-team identity used to mark "your team" rows for authenticated viewers. */
export interface ActiveTeamRef {
  id: string;
  name: string;
}

export type LeagueHomeData =
  | { notFound: true }
  | { blocked: true; league: { name: string } }
  | {
      ok: true;
      league: { id: string; name: string; logoUrl: string | null; visibility: string };
      theme: ReturnType<typeof mergeWithThemeDefaults>;
      season: string;
      /** Every season, newest first (names only; `seasonOptions` has the marks). */
      seasons: string[];
      seasonOptions: SeasonOption[];
      /** Set when the current season is shown before anything is in it. */
      notStarted: SeasonView['notStarted'];
      standings: StandingRow[];
      divisions: Array<StandingsDivisionGroup<StandingRow>>;
      defaultBoards: {
        batting: LeaderBoardResult[];
        pitching: LeaderBoardResult[];
        team: LeaderBoardResult[];
        special: LeaderBoardResult[];
      };
      customBoards: LeaderBoardResult[];
      spotlights: Database['public']['Tables']['league_spotlight_snapshot']['Row'][];
      recent: RecentGame[];
      upcoming: UpcomingGame[];
      /** The season shown comes from imported history: it has no games here, so no Around the League. */
      isImported: boolean;
      /** Set for leagues that schedule their own games; `recent`/`upcoming` are then empty. */
      leagueGames: LeagueGamesAround | null;
      /** `games` is null for an imported season without team records: unknown, not zero. */
      counters: { teams: number; games: number | null };
      /** ISO timestamp of the most recent snapshot row, for the "Updated N ago" pill. */
      updatedAt: string | null;
      /** The league has imported game results, so the page links its History page. */
      hasHistory: boolean;
      /** Current announcements and sponsor ads; null when hidden, empty or not on the plan. */
      announcements: LeaguePromotionBlocks['announcements'];
      sponsorAds: LeaguePromotionBlocks['sponsorAds'];
      promotionsChangeAt: LeaguePromotionBlocks['promotionsChangeAt'];
      /** The league's organization, for the footer's "Part of X" link; null for an automatic one. */
      organization: LeagueOrganizationLink | null;
      /** Season name of the organization's open registration period, for the Register banner; null when none. */
      registerSeasonName: string | null;
      /**
       * The Champions & Awards section: the season shown, else the newest season
       * with an entry (`isFallback`); null when the league has none.
       */
      awards: { block: PublicAwardSeasonBlock; isFallback: boolean } | null;
      /** The league has a champion or award winner, so the page links its awards page. */
      hasAwards: boolean;
      /** Teams section: the shown season's teams (see `teamsForSeason`); empty when the read failed. */
      teams: LeagueTeam[];
      /** The league's divisions by name, for grouping the Teams section. */
      teamDivisions: Array<{ id: string; name: string }>;
      /** Ids of league-owned teams, which have team pages (a serializable `Set`). */
      leagueOwnedIds: string[];
    };

/** Minimal league identity/visibility lookup for metadata (no snapshot reads). */
export async function getLeagueMeta(slug: string): Promise<{ name: string; visibility: string } | null> {
  const db = createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const { data, error } = await db.from('leagues').select('name, visibility').eq('slug', slug).maybeSingle();
  if (error) {
    console.error(`[league-home] meta lookup failed slug=${slug}: ${error.message}`);
    return null;
  }
  return data ? { name: data.name, visibility: data.visibility } : null;
}

/** A single public league as shown in the discovery directory at /leagues. */
export interface PublicLeagueListItem {
  slug: string;
  name: string;
  logoUrl: string | null;
  stateCode: string | null;
  leagueType: string | null;
  level: string | null;
}

/**
 * List every league with `visibility = 'public'`, alphabetically by name, for the
 * public discovery directory. Uses the service-role client (anon users cannot SELECT
 * `leagues` under RLS) but only ever exposes the columns below — `signed_in` leagues
 * are excluded by the filter. Degrades to an empty list on error rather than throwing,
 * so the directory page never 500s.
 */
export async function listPublicLeagues(): Promise<PublicLeagueListItem[]> {
  const db = createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const { data, error } = await db
    .from('leagues')
    .select('slug, name, logo_url, state_code, league_type, level')
    .eq('visibility', 'public')
    .order('name');
  if (error) {
    console.error(`[league-directory] list failed: ${error.message}`);
    return [];
  }
  return (data ?? []).map((leagueRow) => ({
    slug: leagueRow.slug,
    name: leagueRow.name,
    logoUrl: leagueRow.logo_url,
    stateCode: leagueRow.state_code,
    leagueType: leagueRow.league_type,
    level: leagueRow.level,
  }));
}

const AROUND_THE_LEAGUE_LIMIT = 6;

/**
 * Recent results and upcoming games from the league's own games (one row per
 * game) for the selected season, plus how many it has completed. Degrades to
 * empty on a read error, as the platform-team path does.
 */
async function loadLeagueGamesAround(
  db: SupabaseClient<Database>,
  leagueId: string,
  season: string,
): Promise<{ games: LeagueGamesAround; completedCount: number }> {
  const columns = 'id, home_team_id, away_team_id, home_runs, away_runs, scheduled_at, time_zone';
  const [recentRes, upcomingRes, countRes] = await Promise.all([
    db
      .from('league_games')
      .select(columns)
      .eq('league_id', leagueId)
      .eq('season', season)
      .eq('status', 'completed')
      .order('scheduled_at', { ascending: false })
      .limit(AROUND_THE_LEAGUE_LIMIT),
    db
      .from('league_games')
      .select(columns)
      .eq('league_id', leagueId)
      .eq('season', season)
      .eq('status', 'scheduled')
      .gte('scheduled_at', new Date().toISOString())
      .order('scheduled_at', { ascending: true })
      .limit(AROUND_THE_LEAGUE_LIMIT),
    db
      .from('league_games')
      .select('id', { count: 'exact', head: true })
      .eq('league_id', leagueId)
      .eq('season', season)
      .eq('status', 'completed'),
  ]);
  const readErr = recentRes.error ?? upcomingRes.error ?? countRes.error;
  if (readErr) {
    console.error(`[league-home] league games read failed league=${leagueId} season=${season}: ${readErr.message}`);
    return { games: { recent: [], upcoming: [] }, completedCount: 0 };
  }
  const recentRows = recentRes.data ?? [];
  const upcomingRows = upcomingRes.data ?? [];

  const teamIds = [...new Set([...recentRows, ...upcomingRows].flatMap((g) => [g.home_team_id, g.away_team_id]))];
  const teamsRes = teamIds.length
    ? await db.from('teams').select('id, name').in('id', teamIds)
    : { data: [] as { id: string; name: string }[], error: null };
  const detailErr = teamsRes.error;
  if (detailErr) {
    console.error(`[league-home] league game details failed league=${leagueId} season=${season}: ${detailErr.message}`);
    return { games: { recent: [], upcoming: [] }, completedCount: countRes.count ?? 0 };
  }
  const nameById = new Map((teamsRes.data ?? []).map((t) => [t.id, t.name]));

  // The runs of the result that counts, which refreshLeagueGame keeps on the league game.
  const toItem = (g: (typeof recentRows)[number], withRuns: boolean): LeagueGameItem => {
    const hasRuns = withRuns && g.home_runs !== null && g.away_runs !== null;
    return {
      id: g.id,
      homeTeamId: g.home_team_id,
      homeName: nameById.get(g.home_team_id) ?? 'Team',
      awayTeamId: g.away_team_id,
      awayName: nameById.get(g.away_team_id) ?? 'Team',
      ...(hasRuns ? { homeRuns: g.home_runs as number, awayRuns: g.away_runs as number } : {}),
      scheduledAt: g.scheduled_at,
      timeZone: g.time_zone,
    };
  };
  return {
    games: {
      recent: recentRows.map((g) => toItem(g, true)),
      upcoming: upcomingRows.map((g) => toItem(g, false)),
    },
    completedCount: countRes.count ?? 0,
  };
}

/**
 * The member teams' season ids with this name: a league whose teams create
 * their own games counts a game toward the league season its team's season
 * names. Empty (and logged) on a read error, since recent games are secondary.
 */
async function teamSeasonIds(db: SupabaseClient<Database>, teamIds: string[], season: string, leagueId: string): Promise<string[]> {
  if (teamIds.length === 0 || !season) return [];
  const { data, error } = await db.from('seasons').select('id').in('team_id', teamIds).eq('name', season);
  if (error) {
    console.error(`[league-home] team seasons read failed league=${leagueId} season=${season}: ${error.message}`);
    return [];
  }
  return (data ?? []).map((row) => row.id);
}

export async function getLeagueHomeData(
  slug: string,
  isAuthed: boolean,
  seasonParam?: string,
  activeTeam?: ActiveTeamRef | null,
): Promise<LeagueHomeData> {
  const db = createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);

  const { data: league, error: leagueErr } = await db
    .from('leagues')
    .select('*')
    .eq('slug', slug)
    .maybeSingle();
  if (leagueErr) {
    // A query failure is not a 404 — surface it so it's observable.
    console.error(`[league-home] league lookup failed slug=${slug}: ${leagueErr.message}`);
    throw new Error('Failed to load league. Please try again.');
  }
  if (!league) return { notFound: true };
  if (resolveVisibility(league.visibility, isAuthed) === 'blocked') {
    return { blocked: true, league: { name: league.name } };
  }

  const theme = mergeWithThemeDefaults(league.home_theme);
  // Every season (played, imported, and the current one), the one shown, and
  // which snapshot rows it reads.
  const seasonView = await loadSeasonView(db, league.id, league.current_season, seasonParam);
  const { season, source } = seasonView;
  const isImported = source === 'import';

  const [
    { data: standings, error: standingsErr },
    { data: playerSnap, error: playerErr },
    { data: teamSnap, error: teamErr },
    { data: spots, error: spotsErr },
    { data: leagueDivisions, error: divisionsErr },
    leagueTeams,
  ] = await Promise.all([
    db.from('league_standings_snapshot').select('*').eq('league_id', league.id).eq('season', season).eq('source', source),
    // Leaderboards rank each player's whole-season line (a traded player once),
    // every page of them, so the qualifying cutoff matches the League Stats page.
    fetchAllPlayerSnapshots(db, league.id, season, source),
    db.from('league_team_stat_snapshot').select('*').eq('league_id', league.id).eq('season', season).eq('source', source),
    db.from('league_spotlight_snapshot').select('*').eq('league_id', league.id).eq('season', season).eq('source', source),
    db.from('league_divisions').select('id, name').eq('league_id', league.id),
    // League-owned teams have pages like app teams. A failed read is reported and the page still renders.
    loadLeagueTeams(db, league.id).then(
      (teams) => teams,
      (error): LeagueTeam[] => {
        reportError('league.teams', error, { details: { leagueId: league.id, step: 'getLeagueHomeData' } });
        return [];
      },
    ),
  ]);
  const snapErr = standingsErr || playerErr || teamErr || spotsErr || divisionsErr;
  if (snapErr) {
    console.error(`[league-home] snapshot read failed league=${league.id} season=${season}: ${snapErr.message}`);
    throw new Error('Failed to load league data. Please try again.');
  }

  // Same order (and tie-break) as the stats page's Teams tab and the team-page rank.
  const standingsSorted = (standings ?? []).sort(compareStandings);
  // Per-division breakdown for the public page. Empty when the league has no
  // divisions; unassigned rows appear only in the overall table.
  const divisions = groupStandingsByDivision(standingsSorted, leagueDivisions ?? []);
  // Opponent rows (team_id null) aggregate games against multiple platform teams,
  // so derive games-played metrics from platform rows only — otherwise leaderboard
  // qualifiers and game counts inflate.
  const platformStandings = standingsSorted.filter((r): r is typeof r & { team_id: string } => Boolean(r.team_id));
  // Tolerates a malformed leader_config rather than 500ing the public page.
  // An imported season's teams are mostly historical (opponent) rows, each
  // holding its own imported record, so they count toward games played there.
  const { minsFor, leaderConfig } = qualifierBasisFor({
    gameStandings: isImported ? standingsSorted : platformStandings,
    allStandings: standingsSorted,
    players: playerSnap ?? [],
    leaderConfigRaw: league.leader_config,
    level: league.level,
  });

  // "Your team" marking only applies to authenticated viewers with an active team.
  const ourRef: ActiveTeamRef | null = isAuthed ? activeTeam ?? null : null;

  const leagueOwnedIds = leagueOwnedIdSet(leagueTeams);
  const seasonDivisions = new Map<string, string | null>(
    standingsSorted.flatMap((r) => {
      const id = r.team_id ?? r.opponent_team_id;
      return id ? [[id, r.division_id ?? null] as [string, string | null]] : [];
    }),
  );
  const teams = teamsForSeason(leagueTeams, seasonDivisions, season === league.current_season);

  const board = (statKey: StatKey, label?: string, limit = 10): LeaderBoardResult => {
    const def = getStatDef(statKey);
    const rows: LeaderRow[] =
      def.subject === 'team'
        ? (teamSnap ?? []).map((t) => ({
            id: t.team_id ?? t.opponent_team_id ?? t.team_name,
            name: t.team_name,
            teamId: linkableTeamId(t, leagueOwnedIds) ?? undefined,
            value: getStatValue(t.stats, def.field),
            qualifierValue: 1,
          }))
        : toLeaderRows(playerSnap ?? [], statKey, isAuthed, minsFor, leagueOwnedIds);
    // Each player row carries its own minimum (qualifierMin); team rows need none.
    const ranked = buildLeaderboard(rows, def, { minQualifier: 0, limit });
    // prevRank is left null for v1 — there is no retained prior-period snapshot to
    // diff against, and the spec forbids fabricating deltas (LEADERBOARD_ALIGNMENT §6).
    // The exact minimum stays on the server: a cutoff set by an opted-out player
    // would otherwise give away that player's PA or outs.
    const enriched: LeaderHomeRow[] = ranked.map(({ qualifierMin: _qualifierMin, ...r }) => ({
      ...r,
      ours: isOursRow(def, r, ourRef),
      prevRank: null,
    }));
    return { def, label: label ?? def.label, rows: enriched };
  };

  const recorded = (statKey: StatKey): boolean => boardIsRecorded(getStatDef(statKey), playerSnap ?? []);

  // Recent results + upcoming — only platform teams record their own games;
  // opponent teams (team_id null) appear in standings but never as games.team_id.
  const teamIds = platformStandings.map((r) => r.team_id);
  let recent: RecentGame[] = [];
  let upcoming: UpcomingGame[] = [];
  let leagueGames: LeagueGamesAround | null = null;
  let completedLeagueGames = 0;
  // An imported season has no games in InningLink to show.
  const seasonIds = isImported || league.schedules_games ? [] : await teamSeasonIds(db, teamIds, season, league.id);
  if (isImported) {
    // Nothing to load.
  } else if (league.schedules_games) {
    const around = await loadLeagueGamesAround(db, league.id, season);
    leagueGames = around.games;
    completedLeagueGames = around.completedCount;
  } else if (seasonIds.length) {
    const teamNameById = new Map<string, string>(platformStandings.map((r) => [r.team_id, r.team_name]));
    const [
      { data: recentGames, error: recentErr },
      { data: upcomingGames, error: upcomingErr },
    ] = await Promise.all([
      db
        .from('games')
        .select('id, team_id, opponent_name, opponent_team_id, home_score, away_score, location_type, neutral_home_team, scheduled_at')
        .in('team_id', teamIds)
        .in('season_id', seasonIds)
        .is('tournament_id', null)
        .eq('status', 'completed')
        .order('scheduled_at', { ascending: false })
        .limit(6),
      db
        .from('games')
        .select('id, team_id, opponent_name, opponent_team_id, scheduled_at, time_zone')
        .in('team_id', teamIds)
        .in('season_id', seasonIds)
        .is('tournament_id', null)
        .eq('status', 'scheduled')
        .order('scheduled_at', { ascending: true })
        .limit(6),
    ]);
    // Recent/upcoming is a secondary section — log so a regression is observable,
    // but degrade to empty rather than failing the whole page (standings + leaders
    // already loaded). Snapshot reads above still hard-fail since they *are* the page.
    if (recentErr || upcomingErr) {
      console.error(
        `[league-home] games read failed league=${league.id} season=${season} teams=${teamIds.length}: ${(recentErr ?? upcomingErr)!.message}`,
      );
    }
    recent = (recentGames ?? []).map((g) => mapRecentGame(g, teamNameById.get(g.team_id) ?? 'Team', g.team_id, leagueOwnedIds));
    upcoming = (upcomingGames ?? []).map((g) => mapUpcomingGame(g, teamNameById.get(g.team_id) ?? 'Team', leagueOwnedIds));
  }

  // Count games from platform rows only (each league matchup is recorded by both
  // platform teams, hence the /2 below). Opponent inverse records would double-count.
  // An imported season's teams are mostly historical (opponent rows), and its
  // records come straight from the import, so count every row there.
  const totalGames = (isImported ? standingsSorted : platformStandings).reduce(
    (s, r) => s + r.wins + r.losses + r.ties,
    0,
  );

  // Imported past seasons only add a link, so a failed read hides it rather than failing the page.
  const { count: historyCount, error: historyErr } = await db
    .from('historical_games')
    .select('id', { count: 'exact', head: true })
    .eq('league_id', league.id);
  if (historyErr) console.error(`[league-home] history count failed league=${league.id}: ${historyErr.message}`);

  // Awards are a section of their own: a failed read is logged and hides it, never failing the page.
  let awards: { block: PublicAwardSeasonBlock; isFallback: boolean } | null = null;
  let hasAwards = false;
  try {
    const all = await loadLeagueAwardsPublic(db, league.id, isAuthed);
    hasAwards = all.seasons.length > 0;
    const picked = pickSectionSeason(season, all.seasons.map((s) => s.season));
    const block = picked ? all.seasons.find((s) => s.season === picked.season) : undefined;
    if (picked && block) awards = { block, isFallback: picked.isFallback };
  } catch (error) {
    console.error(`[league-home] awards read failed league=${league.id}:`, error);
  }

  // Announcements and sponsor ads never fail the page (a failed read is reported and shows none).
  const [{ announcements, sponsorAds, promotionsChangeAt }, organization, registerBanner] = await Promise.all([
    loadLeaguePromotions(db, league, new Date()),
    loadLeagueOrganizationLink(db, league.organization_id),
    league.organization_id ? loadOpenRegistrationBanner(db, league.organization_id) : null,
  ]);

  // Most-recent snapshot write across the loaded tables, for the "Updated N ago" pill.
  const updatedAt =
    [...(standings ?? []), ...(playerSnap ?? []), ...(teamSnap ?? [])]
      .map((r) => r.updated_at)
      .filter((t): t is string => !!t)
      .sort((a, b) => b.localeCompare(a))[0] ?? null;

  return {
    ok: true,
    league: { id: league.id, name: league.name, logoUrl: league.logo_url, visibility: league.visibility },
    theme,
    season,
    seasons: seasonView.options.map((option) => option.season),
    seasonOptions: seasonView.options,
    notStarted: seasonView.notStarted,
    standings: standingsSorted,
    divisions,
    // Route each curated board into its tab by the catalog's `group` field.
    defaultBoards: groupBoardsByCategory(DEFAULT_BOARD_KEYS.filter(recorded).map((key) => board(key))),
    customBoards: leaderConfig.custom.filter((c) => recorded(c.statKey)).map((c) => board(c.statKey, c.label, c.limit)),
    spotlights: spots ?? [],
    isImported,
    recent,
    upcoming,
    leagueGames,
    counters: {
      teams: standingsSorted.length,
      // A league game is one row, so completed ones are counted as they are.
      games:
        isImported && standingsSorted.length === 0
          ? null
          : league.schedules_games && !isImported
            ? completedLeagueGames
            : Math.floor(totalGames / 2),
    },
    updatedAt,
    hasHistory: (historyCount ?? 0) > 0,
    announcements,
    sponsorAds,
    promotionsChangeAt,
    organization,
    registerSeasonName: registerBanner?.seasonName ?? null,
    awards,
    hasAwards,
    teams,
    teamDivisions: [...(leagueDivisions ?? [])].sort((a, b) => a.name.localeCompare(b.name)),
    leagueOwnedIds: [...leagueOwnedIds],
  };
}

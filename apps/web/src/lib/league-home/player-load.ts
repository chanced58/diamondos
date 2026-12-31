import type { Database } from '@baseball/database';
import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/stateless-client';
import { compareSeasonNames, memberDisplayName, mergeWithThemeDefaults, publicDisplayName } from '@baseball/shared';
import { statInningsFromSettings } from '@/lib/stats/stat-innings';
import { resolveVisibility } from './load';
import { leaguesUserBelongsTo } from './player-access';
import { buildPlayerCard, shownLines, type PlayerCard, type PlayerLine, type PlayerPageLeague } from './player-page';
import type { SeasonRow } from './season-view';
import { teamHref } from './team-href';
import { authorizeLeagueStaff } from '@/lib/services/league-admin/authorize';
import { loadPlayerMergeSummaries, type PlayerMergeSummary } from '@/lib/services/league-admin/player-merges';
import { loadActiveMerges, mergeMapForSeason } from '@/lib/league-snapshot/player-merges';

export type PlayerPageData =
  | { notFound: true }
  /** A duplicate whose lines here were all combined into one kept player: show theirs. */
  | { redirectTo: string }
  | { blocked: 'sign_in' | 'members_only'; league: { name: string }; slug: string }
  | ({
      ok: true;
      slug: string;
      league: { id: string; name: string };
      theme: ReturnType<typeof mergeWithThemeDefaults>;
      player: { name: string; currentTeam: { name: string; href: string | null } | null };
      /** The combine tool, for league admins and platform admins of this league only. */
      admin: { leagueId: string; merges: PlayerMergeSummary[] } | null;
    } & PlayerCard);

interface LeagueRow {
  id: string;
  slug: string;
  name: string;
  visibility: string;
  players_may_be_minors: boolean;
  home_theme?: unknown;
  scoring_settings: unknown;
}

const LEAGUE_COLUMNS = 'id, slug, name, visibility, players_may_be_minors, scoring_settings';
const PAGE_SIZE = 1000;
const LOAD_ERROR = 'Failed to load player. Please try again.';

function serviceClient(): SupabaseClient {
  return createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!) as unknown as SupabaseClient;
}

function fail(what: string, detail: string): never {
  console.error(`[player-page] ${what}: ${detail}`);
  throw new Error(LOAD_ERROR);
}

/** Every snapshot line of these players, page by page past the row cap. */
async function readPlayerLines(db: SupabaseClient, playerIds: string[]): Promise<PlayerLine[]> {
  const lines: PlayerLine[] = [];
  for (let from = 0; ; ) {
    const { data, error } = await db
      .from('league_player_stat_snapshot')
      .select(
        'league_id, season, source, scope, player_id, team_id, opponent_team_id, team_name, first_name, last_name, public_opt_out, stats, plate_appearances, innings_pitched_outs',
      )
      .in('player_id', playerIds)
      .order('league_id')
      .order('season')
      .order('source')
      .order('scope')
      .order('player_id')
      .order('team_id')
      .order('opponent_team_id')
      .range(from, from + PAGE_SIZE - 1);
    if (error) fail('snapshot read failed', `players=${playerIds.join(',')} ${error.message}`);
    const page = (data ?? []) as PlayerLine[];
    if (page.length === 0) return lines;
    lines.push(...page);
    from += page.length;
  }
}

/** The page player's record plus every record linked to the same account. */
async function accountPlayerIds(db: SupabaseClient, playerId: string): Promise<string[]> {
  const { data: player, error } = await db.from('players').select('user_id').eq('id', playerId).maybeSingle();
  if (error) fail('player read failed', `player=${playerId} ${error.message}`);
  const userId = (player as { user_id: string | null } | null)?.user_id;
  if (!userId) return [playerId];
  const { data: linked, error: linkedError } = await db.from('players').select('id').eq('user_id', userId);
  if (linkedError) fail('linked players read failed', `player=${playerId} ${linkedError.message}`);
  return [...new Set([playerId, ...((linked ?? []) as Array<{ id: string }>).map((p) => p.id)])];
}

async function leagueSeasons(db: SupabaseClient, leagueId: string): Promise<SeasonRow[]> {
  const { data, error } = await db.rpc('league_snapshot_seasons', { p_league_id: leagueId });
  if (error) fail('season list failed', `league=${leagueId} ${error.message}`);
  return ((data ?? []) as Array<{ season: string; has_live_play: boolean; has_import: boolean }>).map((row) => ({
    season: row.season,
    hasLivePlay: row.has_live_play,
    hasImport: row.has_import,
  }));
}

/** The leagues among `rows` this viewer may see player pages of: its visibility, and its minors rule. */
async function visibleLeagues(db: SupabaseClient, rows: LeagueRow[], viewerUserId: string | null): Promise<LeagueRow[]> {
  const open = rows.filter((l) => resolveVisibility(l.visibility, !!viewerUserId) === 'ok');
  const minors = open.filter((l) => l.players_may_be_minors).map((l) => l.id);
  if (minors.length === 0) return open;
  const belongs = viewerUserId ? await leaguesUserBelongsTo(db, viewerUserId, minors) : new Set<string>();
  return open.filter((l) => !l.players_may_be_minors || belongs.has(l.id));
}

/** A season name no combine names: stands for every season only all-season combines cover. */
const OTHER_SEASONS = '\u0000other seasons';

/**
 * The one player all of `playerId`'s combined seasons end at in this league,
 * chains followed per season as the snapshot builders follow them, else null
 * (not combined, or seasons that end at different players).
 */
async function combinedInto(db: SupabaseClient, leagueId: string, playerId: string): Promise<string | null> {
  const merges = await loadActiveMerges(db, leagueId).catch((error: Error) =>
    fail('combine lookup failed', `league=${leagueId} player=${playerId} ${error.message}`),
  );
  const seasons = new Set<string>([OTHER_SEASONS]);
  for (const merge of merges) for (const season of merge.seasons ?? []) seasons.add(season);
  const targets = new Set<string>();
  for (const season of seasons) {
    const target = mergeMapForSeason(merges, season).get(playerId);
    if (target) targets.add(target);
  }
  return targets.size === 1 ? [...targets][0] : null;
}

/** The combine tool for a league admin or platform admin of the league; null for everyone else. */
async function combineTool(
  db: SupabaseClient,
  leagueId: string,
  playerId: string,
  viewerUserId: string | null,
): Promise<{ leagueId: string; merges: PlayerMergeSummary[] } | null> {
  if (!viewerUserId) return null;
  const access = await authorizeLeagueStaff(db, viewerUserId, leagueId, { requireAdmin: true, allowPlatformAdmin: true });
  if (!access.ok) return null;
  return { leagueId, merges: await loadPlayerMergeSummaries(db, leagueId, playerId) };
}

/** No batting or pitching tables: the page shows "No stats recorded yet." */
const EMPTY_CARD: PlayerCard = { batting: null, pitching: null, eraFootnote: null, showLeagueColumn: false };

/**
 * The page of a player with no line shown in this league, for league admins
 * and platform admins only, when combines feed them here: Undo lives on this
 * page, and a combine can leave the kept player nothing shown (a registered
 * player with no stats kept over a duplicate whose imported lines sit in a
 * season the league shows from live play). Named from the players row, with
 * no stats. Null for anyone else, or a player no combine feeds.
 */
async function combineOnlyPage(
  db: SupabaseClient,
  league: LeagueRow,
  slug: string,
  playerId: string,
  viewerUserId: string | null,
): Promise<PlayerPageData | null> {
  const admin = await combineTool(db, league.id, playerId, viewerUserId);
  if (!admin || admin.merges.length === 0) return null;
  const { data, error } = await db.from('players').select('first_name, last_name').eq('id', playerId).maybeSingle();
  if (error) fail('player name read failed', `league=${league.id} player=${playerId} ${error.message}`);
  const player = data as { first_name: string | null; last_name: string | null } | null;
  if (!player) return null;
  return {
    ok: true,
    slug,
    admin,
    league: { id: league.id, name: league.name },
    theme: mergeWithThemeDefaults(league.home_theme as Parameters<typeof mergeWithThemeDefaults>[0]),
    player: {
      name: memberDisplayName({ firstName: player.first_name ?? '', lastName: player.last_name ?? '' }),
      currentTeam: null,
    },
    ...EMPTY_CARD,
  };
}

/**
 * The player page at /l/[slug]/player/[playerId]: the player's lines from
 * every league (their record and any linked to the same account), each league
 * showing the source its pages show, filtered by each league's visibility and
 * minors rule and, for the public, by opt-out. 404 when the player has no line
 * shown in this league, except for league admins and platform admins of a
 * player combines feed (`combineOnlyPage`), so Undo stays reachable. Reads
 * with the service role; throws on a read error.
 */
export async function getPlayerPageData(
  slug: string,
  playerId: string,
  viewerUserId: string | null,
): Promise<PlayerPageData> {
  const db = serviceClient();
  const isAuthed = !!viewerUserId;

  const { data: leagueData, error: leagueError } = await db
    .from('leagues')
    .select(`${LEAGUE_COLUMNS}, home_theme`)
    .eq('slug', slug)
    .maybeSingle();
  if (leagueError) fail('league lookup failed', `slug=${slug} ${leagueError.message}`);
  const league = leagueData as LeagueRow | null;
  if (!league) return { notFound: true };

  if (resolveVisibility(league.visibility, isAuthed) === 'blocked') {
    return { blocked: 'sign_in', league: { name: league.name }, slug };
  }
  if (league.players_may_be_minors) {
    if (!viewerUserId) return { blocked: 'sign_in', league: { name: league.name }, slug };
    const belongs = await leaguesUserBelongsTo(db, viewerUserId, [league.id]);
    if (!belongs.has(league.id)) return { blocked: 'members_only', league: { name: league.name }, slug };
  }

  // The player must have a line in this league before anything else is read.
  const { data: here, error: hereError } = await db
    .from('league_player_stat_snapshot')
    .select('player_id')
    .eq('league_id', league.id)
    .eq('player_id', playerId)
    .limit(1);
  if (hereError) fail('snapshot lookup failed', `league=${league.id} player=${playerId} ${hereError.message}`);
  if (!here || here.length === 0) {
    const keptPlayer = await combinedInto(db, league.id, playerId);
    if (keptPlayer) return { redirectTo: keptPlayer };
    return (await combineOnlyPage(db, league, slug, playerId, viewerUserId)) ?? { notFound: true };
  }

  let lines = await readPlayerLines(db, await accountPlayerIds(db, playerId));
  // The public sees the joined career only when no joined record opted out.
  if (!isAuthed && lines.some((line) => line.player_id !== playerId) && lines.some((line) => line.public_opt_out)) {
    lines = lines.filter((line) => line.player_id === playerId);
  }

  const otherIds = [...new Set(lines.map((l) => l.league_id))].filter((id) => id !== league.id);
  let otherLeagues: LeagueRow[] = [];
  if (otherIds.length > 0) {
    const { data, error } = await db.from('leagues').select(LEAGUE_COLUMNS).in('id', otherIds);
    if (error) fail('leagues read failed', `player=${playerId} ${error.message}`);
    otherLeagues = await visibleLeagues(db, (data ?? []) as LeagueRow[], viewerUserId);
  }

  const leagues = new Map<string, PlayerPageLeague>();
  await Promise.all(
    [league, ...otherLeagues].map(async (l) => {
      leagues.set(l.id, {
        id: l.id,
        slug: l.slug,
        name: l.name,
        statInnings: statInningsFromSettings(l.scoring_settings),
        seasons: await leagueSeasons(db, l.id),
      });
    }),
  );

  const shown = shownLines(lines, leagues).filter((line) => isAuthed || !line.public_opt_out);
  const linesHere = shown.filter((line) => line.league_id === league.id);
  if (linesHere.length === 0) {
    return (await combineOnlyPage(db, league, slug, playerId, viewerUserId)) ?? { notFound: true };
  }

  // Name and current team from the newest season in this league.
  const newest = [...linesHere].sort(
    (a, b) => compareSeasonNames(a.season, b.season) || (a.scope === 'season' ? -1 : 1) - (b.scope === 'season' ? -1 : 1),
  )[0];
  const nameParts = { firstName: newest.first_name, lastName: newest.last_name };

  return {
    ok: true,
    slug,
    admin: await combineTool(db, league.id, playerId, viewerUserId),
    league: { id: league.id, name: league.name },
    theme: mergeWithThemeDefaults(league.home_theme as Parameters<typeof mergeWithThemeDefaults>[0]),
    player: {
      name: isAuthed ? memberDisplayName(nameParts) : publicDisplayName(nameParts),
      currentTeam: {
        name: newest.team_name,
        href: newest.team_id ? teamHref(slug, newest.team_id, newest.season) : null,
      },
    },
    ...buildPlayerCard(shown, leagues, league.id),
  };
}

/**
 * What the page's metadata needs, without the snapshot reads; null for an
 * unknown league. The name is withheld (null) where the page itself could be
 * hidden — a signed-in-only or minors league — and for an opted-out player, so
 * the title never names a player or says whether one is in the league.
 */
export async function getPlayerMeta(
  slug: string,
  playerId: string,
): Promise<{ leagueName: string; publicName: string | null; private: boolean } | null> {
  const db = serviceClient();
  const { data: leagueData, error } = await db.from('leagues').select(LEAGUE_COLUMNS).eq('slug', slug).maybeSingle();
  if (error) {
    console.error(`[player-page] meta lookup failed slug=${slug}: ${error.message}`);
    return null;
  }
  const league = leagueData as LeagueRow | null;
  if (!league) return null;
  const isPrivate = league.visibility === 'signed_in' || league.players_may_be_minors;
  if (isPrivate) return { leagueName: league.name, publicName: null, private: true };
  const { data: rows, error: rowError } = await db
    .from('league_player_stat_snapshot')
    .select('first_name, last_name, public_opt_out')
    .eq('league_id', league.id)
    .eq('player_id', playerId)
    .limit(1);
  if (rowError) console.error(`[player-page] meta name lookup failed league=${league.id} player=${playerId}: ${rowError.message}`);
  const row = (rows ?? [])[0] as { first_name: string; last_name: string; public_opt_out: boolean } | undefined;
  return {
    leagueName: league.name,
    publicName: row && !row.public_opt_out ? publicDisplayName({ firstName: row.first_name, lastName: row.last_name }) : null,
    private: false,
  };
}

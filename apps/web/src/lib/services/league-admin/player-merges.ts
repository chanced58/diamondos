import type { Database } from '@baseball/database';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  compareSeasonNames,
  createPlayerMergeInputSchema,
  mergeCandidatesInputSchema,
  playerMergesInputSchema,
  undoPlayerMergeInputSchema,
} from '@baseball/shared';
import { reportError } from '@/lib/errors/report-error';
import { rebuildImportedSeasonSnapshot } from '@/lib/league-snapshot/imported/rebuild-imported';
import { recomputeLeagueSnapshot } from '@/lib/league-snapshot/recompute';
import { shownLines, type PlayerLine, type PlayerPageLeague } from '@/lib/league-home/player-page';
import type { SeasonRow } from '@/lib/league-home/season-view';
import { authorizeLeagueStaff } from './authorize';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '../result';

/**
 * Combine league players (CLAUDE.md LeaguePlayerCombine): a league admin
 * credits a duplicate record's seasons in the league to the kept player.
 * Saved in `league_player_merges` through `create_league_player_merge` /
 * `undo_league_player_merge`; the league snapshot rebuilds apply it, so each
 * save and undo rebuilds the seasons it touches. Stats only: no player,
 * roster or account record changes.
 */

export interface MergeCandidateSeason {
  season: string;
  teamNames: string[];
  source: 'live' | 'import';
  plateAppearances: number;
  inningsPitchedOuts: number;
  /** The kept player also has a line this season; the two add up. */
  keptHasLine: boolean;
}

export interface MergeCandidate {
  playerId: string;
  name: string;
  /** Newest first. */
  seasons: MergeCandidateSeason[];
}

export interface PlayerMergeSummary {
  id: string;
  duplicatePlayerId: string;
  duplicateName: string;
  /** Null: all seasons, now and later. */
  seasons: string[] | null;
  createdAt: string;
  createdByName: string | null;
}

const ADMIN_ONLY = 'Only league admins can combine players.';
const FAILED = 'Something went wrong. Please try again.';
const SAVED_NOTE = 'Combined. The stats will finish updating within six hours.';
const UNDONE_NOTE = 'Undone. The stats will finish updating within six hours.';
const MAX_CANDIDATES = 20;
const SEARCH_ROWS = 200;
const PAGE_SIZE = 1000;
const MAX_CHAIN = 50;

const HINT_MESSAGES: Record<string, string> = {
  merge_source_has_account: 'This player has an app account. Open their page and combine the other record into them instead.',
  merge_seasons_overlap: 'Some of these seasons are already combined into another player.',
  merge_cycle: 'That would combine these players into each other.',
  merge_different_accounts: 'These records belong to two different app accounts.',
  merge_guest_player: "Guest players can't be combined.",
  merge_same_player: 'Pick a different player.',
  merge_player_not_found: 'That player no longer exists.',
};
const NOT_FOUND = 'This combine was already undone.';

const LINE_COLUMNS =
  'league_id, season, source, scope, player_id, team_id, opponent_team_id, team_name, first_name, last_name, public_opt_out, stats, plate_appearances, innings_pitched_outs';

interface MergeRecord {
  id: string;
  source_player_id: string;
  target_player_id: string;
  seasons: string[] | null;
  created_at: string;
  /** Null once the admin's account was deleted. */
  created_by: string | null;
}

function authorizeAdmin(db: SupabaseClient, actorUserId: string, leagueId: string) {
  return authorizeLeagueStaff(db, actorUserId, leagueId, {
    requireAdmin: true,
    allowPlatformAdmin: true,
    forbiddenMessage: ADMIN_ONLY,
  });
}

async function leagueSeasons(db: SupabaseClient, leagueId: string): Promise<SeasonRow[]> {
  const { data, error } = await db.rpc('league_snapshot_seasons', { p_league_id: leagueId });
  if (error) throw new Error(`season list failed (league=${leagueId}): ${error.message}`);
  return ((data ?? []) as Array<{ season: string; has_live_play: boolean; has_import: boolean }>).map((row) => ({
    season: row.season,
    hasLivePlay: row.has_live_play,
    hasImport: row.has_import,
  }));
}

function leagueMap(leagueId: string, seasons: SeasonRow[]): Map<string, PlayerPageLeague> {
  return new Map([[leagueId, { id: leagueId, slug: '', name: '', statInnings: 7, seasons }]]);
}

/** Every snapshot line of these players in the league, page by page past the row cap. */
async function readLeagueLines(db: SupabaseClient, leagueId: string, playerIds: string[]): Promise<PlayerLine[]> {
  if (playerIds.length === 0) return [];
  const lines: PlayerLine[] = [];
  for (let from = 0; ; ) {
    const { data, error } = await db
      .from('league_player_stat_snapshot')
      .select(LINE_COLUMNS)
      .eq('league_id', leagueId)
      .in('player_id', playerIds)
      .order('season')
      .order('source')
      .order('scope')
      .order('player_id')
      .order('team_id')
      .order('opponent_team_id')
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(`snapshot read failed (league=${leagueId}): ${error.message}`);
    const page = (data ?? []) as PlayerLine[];
    if (page.length === 0) return lines;
    lines.push(...page);
    from += page.length;
  }
}

async function readActiveMerges(db: SupabaseClient, leagueId: string): Promise<MergeRecord[]> {
  const merges: MergeRecord[] = [];
  for (let from = 0; ; ) {
    const { data, error } = await db
      .from('league_player_merges')
      .select('id, source_player_id, target_player_id, seasons, created_at, created_by')
      .eq('league_id', leagueId)
      .is('undone_at', null)
      .order('created_at', { ascending: false })
      .order('id')
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(`player merges read failed (league=${leagueId}): ${error.message}`);
    const page = (data ?? []) as MergeRecord[];
    if (page.length === 0) return merges;
    merges.push(...page);
    from += page.length;
  }
}

/** The player plus every player their lines flow on to through active combines (any season). */
function downstreamPlayers(merges: MergeRecord[], playerId: string): Set<string> {
  const ids = new Set([playerId]);
  let frontier = [playerId];
  for (let depth = 0; depth < MAX_CHAIN && frontier.length > 0; depth++) {
    frontier = merges.filter((m) => frontier.includes(m.source_player_id) && !ids.has(m.target_player_id)).map((m) => m.target_player_id);
    for (const id of frontier) ids.add(id);
  }
  return ids;
}

/** The active combines whose chain ends at `playerId`, nearest first. */
function feedingMerges(merges: MergeRecord[], playerId: string): MergeRecord[] {
  const feeding: MergeRecord[] = [];
  const seen = new Set<string>();
  let frontier = [playerId];
  for (let depth = 0; depth < MAX_CHAIN && frontier.length > 0; depth++) {
    const next = merges.filter((m) => frontier.includes(m.target_player_id) && !seen.has(m.id));
    for (const m of next) seen.add(m.id);
    feeding.push(...next);
    frontier = next.map((m) => m.source_player_id);
  }
  return feeding;
}

function fullName(first: string | null | undefined, last: string | null | undefined): string {
  return [first, last].filter((part) => part && part.trim()).join(' ').trim() || 'Unnamed player';
}

/** Distinct season names, newest first. */
function seasonsOf(lines: PlayerLine[]): string[] {
  return [...new Set(lines.map((l) => l.season))].sort(compareSeasonNames);
}

/**
 * Rebuild each season the way it is stored: live rows from games when the
 * season has live play, import rows when it has imports. Returns false when
 * any rebuild failed (reported; the scheduled rebuild finishes it).
 */
async function rebuildSeasons(db: SupabaseClient, leagueId: string, seasons: string[], actorUserId: string): Promise<boolean> {
  let ok = true;
  let rows: SeasonRow[];
  try {
    rows = await leagueSeasons(db, leagueId);
  } catch (error) {
    reportError('league.player-merge', error, { userId: actorUserId, details: { leagueId, seasons } });
    return false;
  }
  for (const season of seasons) {
    const row = rows.find((r) => r.season === season);
    // Each source on its own, so a failed live rebuild still lets the imports rebuild.
    const rebuilds: Array<[string, () => Promise<void>]> = [];
    if (row?.hasLivePlay) rebuilds.push(['live', () => recomputeLeagueSnapshot(db as SupabaseClient<Database>, leagueId, season)]);
    if (row?.hasImport) rebuilds.push(['import', () => rebuildImportedSeasonSnapshot(db, leagueId, season)]);
    for (const [source, rebuild] of rebuilds) {
      try {
        await rebuild();
      } catch (error) {
        ok = false;
        reportError('league.player-merge', error, { userId: actorUserId, details: { leagueId, season, source } });
      }
    }
  }
  return ok;
}

function refusal<T>(error: { message?: string; hint?: string } | null, what: string): ServiceResult<T> {
  const hint = error?.hint ?? '';
  if (hint === 'merge_not_found') return serviceError('not_found', NOT_FOUND);
  const message = HINT_MESSAGES[hint];
  if (message) return serviceError('conflict', message);
  console.error(`[player-merges] ${what} failed: ${error?.message ?? 'unknown error'}`);
  return serviceError('failed', FAILED);
}

/** Players of the league whose name matches, with the seasons the league's pages show for them. */
export async function listMergeCandidates(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<MergeCandidate[]>> {
  const parsed = mergeCandidatesInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { leagueId, targetPlayerId, query } = parsed.data;
  const access = await authorizeAdmin(db, actorUserId, leagueId);
  if (!access.ok) return access;

  try {
    const words = query.toLowerCase().replace(/[^\p{L}\p{N}' -]/gu, ' ').split(/\s+/).filter(Boolean);
    if (words.length === 0) return serviceOk([]);
    const { data, error } = await db
      .from('league_player_stat_snapshot')
      .select('player_id, first_name, last_name')
      .eq('league_id', leagueId)
      .eq('scope', 'season')
      .or(`first_name.ilike.%${words[0]}%,last_name.ilike.%${words[0]}%`)
      .limit(SEARCH_ROWS);
    if (error) throw new Error(`candidate search failed (league=${leagueId}): ${error.message}`);
    const matches = ((data ?? []) as Array<{ player_id: string; first_name: string; last_name: string }>).filter((row) => {
      const name = `${row.first_name} ${row.last_name}`.toLowerCase();
      return row.player_id !== targetPlayerId && words.every((word) => name.includes(word));
    });
    const ids = [...new Set(matches.map((m) => m.player_id))];
    if (ids.length === 0) return serviceOk([]);

    const leagues = leagueMap(leagueId, await leagueSeasons(db, leagueId));
    const shown = shownLines(await readLeagueLines(db, leagueId, [...ids, targetPlayerId]), leagues);
    const keptSeasons = new Set(shown.filter((l) => l.player_id === targetPlayerId).map((l) => l.season));

    const candidates: MergeCandidate[] = [];
    for (const id of ids) {
      const mine = shown.filter((l) => l.player_id === id);
      const seasons = seasonsOf(mine).map((season): MergeCandidateSeason => {
        const ofSeason = mine.filter((l) => l.season === season);
        const seasonLine = ofSeason.find((l) => l.scope === 'season') ?? ofSeason[0];
        const teamLines = ofSeason.filter((l) => l.scope === 'team');
        return {
          season,
          teamNames: [...new Set((teamLines.length ? teamLines : [seasonLine]).map((l) => l.team_name))],
          source: seasonLine.source,
          plateAppearances: seasonLine.plate_appearances,
          inningsPitchedOuts: seasonLine.innings_pitched_outs,
          keptHasLine: keptSeasons.has(season),
        };
      });
      if (seasons.length === 0) continue;
      const newest = mine.find((l) => l.season === seasons[0].season)!;
      candidates.push({ playerId: id, name: fullName(newest.first_name, newest.last_name), seasons });
    }
    candidates.sort((a, b) => a.name.localeCompare(b.name));
    return serviceOk(candidates.slice(0, MAX_CANDIDATES));
  } catch (error) {
    console.error(`[player-merges] listMergeCandidates league=${leagueId} actor=${actorUserId}:`, error);
    return serviceError('failed', FAILED);
  }
}

/** The active combines feeding a kept player, for the player page (no authorization: the caller checked). */
export async function loadPlayerMergeSummaries(
  db: SupabaseClient,
  leagueId: string,
  targetPlayerId: string,
): Promise<PlayerMergeSummary[]> {
  const feeding = feedingMerges(await readActiveMerges(db, leagueId), targetPlayerId);
  if (feeding.length === 0) return [];
  const playerIds = [...new Set(feeding.map((m) => m.source_player_id))];
  const actorIds = [...new Set(feeding.flatMap((m) => (m.created_by ? [m.created_by] : [])))];
  const [players, actors] = await Promise.all([
    db.from('players').select('id, first_name, last_name').in('id', playerIds),
    db.from('user_profiles').select('id, first_name, last_name').in('id', actorIds),
  ]);
  if (players.error) throw new Error(`players read failed (league=${leagueId}): ${players.error.message}`);
  const nameOf = new Map(
    ((players.data ?? []) as Array<{ id: string; first_name: string; last_name: string }>).map((p) => [p.id, fullName(p.first_name, p.last_name)]),
  );
  // A missing actor name only drops "by …"; it never hides a combine.
  if (actors.error) console.error(`[player-merges] actor names read failed league=${leagueId}: ${actors.error.message}`);
  const actorOf = new Map(
    ((actors.data ?? []) as Array<{ id: string; first_name: string; last_name: string }>).map((a) => [a.id, fullName(a.first_name, a.last_name)]),
  );
  return feeding.map((m) => ({
    id: m.id,
    duplicatePlayerId: m.source_player_id,
    duplicateName: nameOf.get(m.source_player_id) ?? 'Unnamed player',
    seasons: m.seasons,
    createdAt: m.created_at,
    createdByName: m.created_by ? actorOf.get(m.created_by) ?? null : null,
  }));
}

export async function listPlayerMerges(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<PlayerMergeSummary[]>> {
  const parsed = playerMergesInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { leagueId, targetPlayerId } = parsed.data;
  const access = await authorizeAdmin(db, actorUserId, leagueId);
  if (!access.ok) return access;
  try {
    return serviceOk(await loadPlayerMergeSummaries(db, leagueId, targetPlayerId));
  } catch (error) {
    console.error(`[player-merges] listPlayerMerges league=${leagueId} player=${targetPlayerId}:`, error);
    return serviceError('failed', FAILED);
  }
}

export async function createPlayerMerge(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ mergeId: string; note: string | null }>> {
  const parsed = createPlayerMergeInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { leagueId, sourcePlayerId, targetPlayerId, seasons } = parsed.data;
  const access = await authorizeAdmin(db, actorUserId, leagueId);
  if (!access.ok) return access;

  let affected: string[];
  try {
    const both = await readLeagueLines(db, leagueId, [sourcePlayerId, targetPlayerId]);
    // The kept player is the page's player, who has a line here; never a record from outside the league.
    if (!both.some((l) => l.player_id === targetPlayerId)) {
      return serviceError('invalid', 'The player to keep has no stats in this league.');
    }
    const lines = both.filter((l) => l.player_id === sourcePlayerId);
    const shownSeasons = new Set(shownLines(lines, leagueMap(leagueId, await leagueSeasons(db, leagueId))).map((l) => l.season));
    if (seasons === 'all') {
      affected = seasonsOf(lines);
      if (affected.length === 0) return serviceError('invalid', 'This player has no stats in this league.');
    } else {
      const unknown = seasons.find((season) => !shownSeasons.has(season));
      if (unknown) return serviceError('invalid', `This player has no stats in ${unknown}.`);
      affected = seasons;
    }
  } catch (error) {
    console.error(`[player-merges] createPlayerMerge read league=${leagueId} source=${sourcePlayerId}:`, error);
    return serviceError('failed', FAILED);
  }

  const { data, error } = await db.rpc('create_league_player_merge', {
    p_league_id: leagueId,
    p_source: sourcePlayerId,
    p_target: targetPlayerId,
    p_seasons: seasons === 'all' ? null : seasons,
    p_actor: actorUserId,
  });
  if (error) return refusal(error as { message?: string; hint?: string }, `create league=${leagueId} source=${sourcePlayerId} target=${targetPlayerId}`);

  const rebuilt = await rebuildSeasons(db, leagueId, affected, actorUserId);
  return serviceOk({ mergeId: data as string, note: rebuilt ? null : SAVED_NOTE });
}

export async function undoPlayerMerge(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ note: string | null }>> {
  const parsed = undoPlayerMergeInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { leagueId, mergeId } = parsed.data;
  const access = await authorizeAdmin(db, actorUserId, leagueId);
  if (!access.ok) return access;

  let affected: string[];
  try {
    const merges = await readActiveMerges(db, leagueId);
    const merge = merges.find((m) => m.id === mergeId);
    if (!merge) return serviceError('not_found', NOT_FOUND);
    // The combined lines sit under the kept player (or further down the chain) until the rebuild.
    affected =
      merge.seasons ?? seasonsOf(await readLeagueLines(db, leagueId, [...downstreamPlayers(merges, merge.target_player_id)]));
  } catch (error) {
    console.error(`[player-merges] undoPlayerMerge read league=${leagueId} merge=${mergeId}:`, error);
    return serviceError('failed', FAILED);
  }

  const { error } = await db.rpc('undo_league_player_merge', { p_league_id: leagueId, p_merge_id: mergeId, p_actor: actorUserId });
  if (error) return refusal(error as { message?: string; hint?: string }, `undo league=${leagueId} merge=${mergeId}`);

  const rebuilt = await rebuildSeasons(db, leagueId, affected, actorUserId);
  return serviceOk({ note: rebuilt ? null : UNDONE_NOTE });
}

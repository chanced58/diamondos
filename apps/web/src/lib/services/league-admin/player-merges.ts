import type { SupabaseClient } from '@supabase/supabase-js';
import {
  combineHistoryPlayerInputSchema,
  createPlayerMergeInputSchema,
  historyCombineCandidatesInputSchema,
  mergeCandidatesInputSchema,
  playerMergesInputSchema,
  undoPlayerMergeInputSchema,
} from '@baseball/shared';
import { shownLines, type PlayerPageLeague } from '@/lib/league-home/player-page';
import type { SeasonRow } from '@/lib/league-home/season-view';
import { authorizeLeagueStaff } from './authorize';
import { leagueSeasons, PAGE_SIZE, readLeagueLines, rebuildSeasons, seasonsOf } from './league-season-rebuild';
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

export interface HistoryCombineCandidate {
  playerId: string;
  name: string;
  /** Newest season's teams, else the registered player's current team, else "Free agent". */
  teamLabel: string;
  /** Newest first; empty for a registered player with no stats. */
  seasons: string[];
  nameManagedHere: boolean;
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
/** Pages of snapshot rows a search reads at most (a player has a row per season and source). */
const SEARCH_PAGES = 5;
/** Distinct players a snapshot search collects before it stops paging: well past MAX_CANDIDATES, since some are left out later. */
const SEARCH_PLAYERS = MAX_CANDIDATES * 3;
const MAX_CHAIN = 50;

const HINT_MESSAGES: Record<string, string> = {
  merge_source_has_account: 'This player has an app account. Open their page and combine the other record into them instead.',
  merge_seasons_overlap: 'Some of these seasons are already combined into another player.',
  merge_cycle: 'That would combine these players into each other.',
  merge_different_accounts: 'These records belong to two different app accounts.',
  merge_guest_player: "Guest players can't be combined.",
  merge_same_player: 'Pick a different player.',
  merge_player_not_found: 'That player no longer exists.',
  merge_source_not_history: 'That player isn’t in this league’s history.',
  merge_target_not_in_league: 'Pick a player in this league.',
  merge_target_combined_away: 'That player was combined into another player. Pick the player they were combined into.',
  rename_not_allowed: "This player's record is managed outside this league, so their name can't be changed here.",
};
const NOT_FOUND = 'This combine was already undone.';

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

function leagueMap(leagueId: string, seasons: SeasonRow[]): Map<string, PlayerPageLeague> {
  return new Map([[leagueId, { id: leagueId, slug: '', name: '', statInnings: 7, seasons }]]);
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

function refusal<T>(error: { message?: string; hint?: string } | null, what: string): ServiceResult<T> {
  const hint = error?.hint ?? '';
  if (hint === 'merge_not_found') return serviceError('not_found', NOT_FOUND);
  const message = HINT_MESSAGES[hint];
  if (message) return serviceError('conflict', message);
  console.error(`[player-merges] ${what} failed: ${error?.message ?? 'unknown error'}`);
  return serviceError('failed', FAILED);
}

interface NamedPlayer {
  player_id: string;
  first_name: string;
  last_name: string;
}

/** Lower-case words of a search, with anything but letters, digits, apostrophes and hyphens dropped. */
function searchWords(query: string): string[] {
  return query.toLowerCase().replace(/[^\p{L}\p{N}' -]/gu, ' ').split(/\s+/).filter(Boolean);
}

function matchesEveryWord(first: string | null, last: string | null, words: string[]): boolean {
  const name = `${first ?? ''} ${last ?? ''}`.toLowerCase();
  return words.every((word) => name.includes(word));
}

/**
 * A PostgREST logical filter (for `.or()`) matching a first or last name that
 * holds every word, so the database applies the whole query before any row
 * limit. The words come from `searchWords`: letters, digits, apostrophes and
 * hyphens only, none of PostgREST's reserved characters (`,` `.` `:` `(` `)`
 * `"`) or LIKE wildcards (`%` `_` `*` `\`), so the raw query never reaches it.
 */
export function nameSearchFilter(words: string[]): string {
  return `and(${words.map((word) => `or(first_name.ilike.%${word}%,last_name.ilike.%${word}%)`).join(',')})`;
}

/**
 * Players with a season line in the league whose name holds every word. Rows
 * repeat per season and source, so the read is ordered by name and paged
 * until enough distinct players are found.
 */
async function searchSnapshotPlayers(db: SupabaseClient, leagueId: string, words: string[]): Promise<NamedPlayer[]> {
  const matches: NamedPlayer[] = [];
  const players = new Set<string>();
  let from = 0;
  for (let page = 0; page < SEARCH_PAGES && players.size < SEARCH_PLAYERS; page++) {
    const { data, error } = await db
      .from('league_player_stat_snapshot')
      .select('player_id, first_name, last_name')
      .eq('league_id', leagueId)
      .eq('scope', 'season')
      .or(nameSearchFilter(words))
      .order('first_name')
      .order('last_name')
      .order('player_id')
      .range(from, from + SEARCH_ROWS - 1);
    if (error) throw new Error(`candidate search failed (league=${leagueId}): ${error.message}`);
    const rows = (data ?? []) as NamedPlayer[];
    if (rows.length === 0) break;
    for (const row of rows) {
      if (!matchesEveryWord(row.first_name, row.last_name, words)) continue;
      matches.push(row);
      players.add(row.player_id);
    }
    // A short page is the last one (SEARCH_ROWS is well under the server's row cap).
    if (rows.length < SEARCH_ROWS) break;
    from += rows.length;
  }
  return matches;
}

interface RegisteredPlayer {
  playerId: string;
  name: string;
  teamName: string | null;
}

interface RegisteredRow {
  player_id: string;
  player: { first_name: string | null; last_name: string | null; team: { name: string } | null } | null;
}

/**
 * Players registered in the league (not guest-only) whose name holds every
 * word. The database applies every cleaned word before the row limit, as the
 * snapshot search does, so a large league isn't read whole or cut off at the
 * row cap.
 */
async function searchRegisteredPlayers(db: SupabaseClient, leagueId: string, words: string[]): Promise<RegisteredPlayer[]> {
  const { data, error } = await db
    .from('league_players')
    .select('player_id, player:players!inner(first_name, last_name, is_guest_only, team:teams(name))')
    .eq('league_id', leagueId)
    .eq('player.is_guest_only', false)
    .or(nameSearchFilter(words), { referencedTable: 'player' })
    .order('player_id')
    .limit(SEARCH_ROWS);
  if (error) throw new Error(`registered player search failed (league=${leagueId}): ${error.message}`);
  return ((data ?? []) as unknown as RegisteredRow[])
    .filter((row) => row.player && matchesEveryWord(row.player.first_name, row.player.last_name, words))
    .map((row) => ({
      playerId: row.player_id,
      name: fullName(row.player?.first_name, row.player?.last_name),
      teamName: row.player?.team?.name ?? null,
    }));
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
    const words = searchWords(query);
    if (words.length === 0) return serviceOk([]);
    const snapshotMatches = await searchSnapshotPlayers(db, leagueId, words);
    const ids = [...new Set(snapshotMatches.map((m) => m.player_id))].filter((id) => id !== targetPlayerId);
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

/**
 * Players a history player can be combined into: the league's registered
 * players and anyone with a season line, matched by every word of the query.
 */
export async function listHistoryCombineCandidates(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<HistoryCombineCandidate[]>> {
  const parsed = historyCombineCandidatesInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { leagueId, historyPlayerId, query } = parsed.data;
  const access = await authorizeAdmin(db, actorUserId, leagueId);
  if (!access.ok) return access;

  try {
    const words = searchWords(query);
    if (words.length === 0) return serviceOk([]);
    const [snapshotMatches, registered, merges] = await Promise.all([
      searchSnapshotPlayers(db, leagueId, words),
      searchRegisteredPlayers(db, leagueId, words),
      readActiveMerges(db, leagueId),
    ]);
    const combinedAway = new Set(merges.filter((m) => m.seasons === null).map((m) => m.source_player_id));
    const registeredById = new Map(registered.map((r) => [r.playerId, r]));
    const ids = [...new Set([...snapshotMatches.map((m) => m.player_id), ...registered.map((r) => r.playerId)])].filter(
      (id) => id !== historyPlayerId && !combinedAway.has(id),
    );
    if (ids.length === 0) return serviceOk([]);

    const leagues = leagueMap(leagueId, await leagueSeasons(db, leagueId));
    const shown = shownLines(await readLeagueLines(db, leagueId, ids), leagues);

    const candidates: Array<Omit<HistoryCombineCandidate, 'nameManagedHere'>> = [];
    for (const id of ids) {
      const mine = shown.filter((l) => l.player_id === id);
      const seasons = seasonsOf(mine);
      const registeredPlayer = registeredById.get(id);
      if (seasons.length === 0) {
        if (registeredPlayer) {
          candidates.push({ playerId: id, name: registeredPlayer.name, teamLabel: registeredPlayer.teamName ?? 'Free agent', seasons: [] });
        }
        continue;
      }
      const ofNewest = mine.filter((l) => l.season === seasons[0]);
      const teamLines = ofNewest.filter((l) => l.scope === 'team');
      const teamNames = [...new Set((teamLines.length ? teamLines : ofNewest).map((l) => l.team_name))];
      candidates.push({
        playerId: id,
        name: registeredPlayer?.name ?? fullName(ofNewest[0].first_name, ofNewest[0].last_name),
        teamLabel: teamNames.join(', '),
        seasons,
      });
    }
    candidates.sort((a, b) => a.name.localeCompare(b.name));
    const top = candidates.slice(0, MAX_CANDIDATES);
    if (top.length === 0) return serviceOk([]);

    const { data: managed, error: managedError } = await db.rpc('league_players_name_managed', {
      p_league_id: leagueId,
      p_player_ids: top.map((c) => c.playerId),
    });
    if (managedError) throw new Error(`name managed read failed (league=${leagueId}): ${managedError.message}`);
    const managedIds = new Set((managed ?? []) as string[]);
    return serviceOk(top.map((c) => ({ ...c, nameManagedHere: managedIds.has(c.playerId) })));
  } catch (error) {
    console.error(`[player-merges] listHistoryCombineCandidates league=${leagueId} actor=${actorUserId}:`, error);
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

async function isRegisteredInLeague(db: SupabaseClient, leagueId: string, playerId: string): Promise<boolean> {
  const { data, error } = await db.from('league_players').select('player_id').eq('league_id', leagueId).eq('player_id', playerId).maybeSingle();
  if (error) throw new Error(`league player read failed (league=${leagueId} player=${playerId}): ${error.message}`);
  return !!data;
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
    // The kept player has a line here or is registered in the league; never a record from outside it.
    if (!both.some((l) => l.player_id === targetPlayerId) && !(await isRegisteredInLeague(db, leagueId, targetPlayerId))) {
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

/**
 * Combine a history player into a league player for all seasons, optionally
 * keeping the history record's name, in one database function; then rebuild
 * the seasons whose lines moved (and the kept player's when it was renamed).
 */
export async function combineHistoryPlayer(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ mergeId: string; note: string | null }>> {
  const parsed = combineHistoryPlayerInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { leagueId, historyPlayerId, keptPlayerId, useHistoryName } = parsed.data;
  const access = await authorizeAdmin(db, actorUserId, leagueId);
  if (!access.ok) return access;

  let historySeasons: string[];
  let keptSeasons: string[];
  try {
    const lines = await readLeagueLines(db, leagueId, [historyPlayerId, keptPlayerId]);
    historySeasons = seasonsOf(lines.filter((l) => l.player_id === historyPlayerId));
    keptSeasons = seasonsOf(lines.filter((l) => l.player_id === keptPlayerId));
  } catch (error) {
    console.error(`[player-merges] combineHistoryPlayer read league=${leagueId} source=${historyPlayerId}:`, error);
    return serviceError('failed', FAILED);
  }

  const { data, error } = await db.rpc('fn_combine_league_history_player', {
    p_league_id: leagueId,
    p_source: historyPlayerId,
    p_target: keptPlayerId,
    p_use_source_name: useHistoryName,
    p_actor: actorUserId,
  });
  if (error) {
    return refusal(error as { message?: string; hint?: string }, `combine history league=${leagueId} source=${historyPlayerId} target=${keptPlayerId}`);
  }
  const result = data as { merge_id?: string; renamed?: boolean } | null;
  if (!result?.merge_id) {
    console.error(`[player-merges] combine history league=${leagueId} source=${historyPlayerId}: unexpected rpc result`, data);
    return serviceError('failed', FAILED);
  }

  const affected = result.renamed ? [...new Set([...historySeasons, ...keptSeasons])] : historySeasons;
  const rebuilt = await rebuildSeasons(db, leagueId, affected, actorUserId);
  return serviceOk({ mergeId: result.merge_id, note: rebuilt ? null : SAVED_NOTE });
}

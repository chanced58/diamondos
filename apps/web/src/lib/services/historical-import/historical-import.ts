import type { SupabaseClient } from '@supabase/supabase-js';
import {
  importedSeasonName,
  seasonContextSchema,
  analyzeImportInputSchema,
  autoDetectMapping,
  buildHistoricalImport,
  commitImportInputSchema,
  findSameNamePlayer,
  sameNamePlayers,
  findSimilarTeam,
  guessSeasonFromFileNames,
  historicalImportAdapterFor,
  previewImportInputSchema,
  previewImportPlayersInputSchema,
  rollbackImportInputSchema,
  sourceTeamKey,
  subjectTeamSchema,
  summarizeImportTotals,
  totalsBalanceWarnings,
  type ColumnMapping,
  type GameCounts,
  type HistoricalCategory,
  type HistoricalImportAdapter,
  type HistoricalImportBuild,
  type ImportedGame,
  type ImportedPlayerLine,
  type HistoricalImportFile,
  type HistoricalSeasonContext,
  type HistoricalStatKind,
  type ImportIssue,
  type ImportTotals,
  type SkippedImportFile,
  type SourceTeamSummary,
  type SubjectTeam,
} from '@baseball/shared';
import { reportError } from '@/lib/errors/report-error';
import {
  completedSeasonBatchIds,
  rebuildImportedSeasonSnapshot,
  seasonFromRows,
} from '@/lib/league-snapshot/imported/rebuild-imported';
import { readAllPages } from '@/lib/league-snapshot/scheduled/load-inputs';
import { ambiguousGameCount, idlessGameDates } from './ambiguous-games';
import { loadLeagueStatInnings } from '@/lib/stats/stat-innings';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '../result';
import { authorizeImportActor, LEAGUE_NOT_SET_UP_MESSAGE, refuseUnreadyLeague } from './authorize';

const IMPORTS_BUCKET = 'imports';

/** At most this many files in one upload. */
export const MAX_IMPORT_FILES = 10;
/** Upload size cap, under the 1 MB server action body limit. A season's two files are ~10 KB. */
export const MAX_IMPORT_BYTES = 900_000;

const SAMPLE_ROWS = 3;
const ID_CHUNK = 200;

// ── Shapes returned to the portal ────────────────────────────────────────────

export interface AnalyzedFile {
  fileName: string;
  category: HistoricalCategory;
  statKind: HistoricalStatKind | null;
  rowCount: number;
  columns: string[];
  proposedMapping: ColumnMapping;
  sampleRows: Record<string, string>[];
}

export interface AnalyzeResult {
  batchId: string;
  files: AnalyzedFile[];
  skippedFiles: SkippedImportFile[];
  /** Every internal field a column can map to, per category. */
  fieldOptions: Record<HistoricalCategory, string[]>;
  seasonGuess: { seasonYear: number | null; seasonLabel: string | null };
}

/** Why the wizard suggested a source team's destination. */
export type TeamSuggestionReason = 'earlier_import' | 'same_name' | 'none';

export interface SourceTeamPreview extends SourceTeamSummary {
  /**
   * Where an earlier import of this league sent the same name, else the team
   * with the same name, else a new historical team.
   */
  suggestion: SubjectTeam;
  suggestionReason: TeamSuggestionReason;
  /**
   * One clearly similar league or historical team, offered as a hint when the
   * suggestion is a new historical team: a similar name alone never picks a team.
   */
  similarTeam: ImportTeamOption | null;
}

/** A player a source player can be matched to: on their team's roster, or put on it by an earlier import. */
export interface TeamPlayerOption {
  playerId: string;
  /** "First Last #J", with " (roster)" for a player on the team's current roster. */
  label: string;
}

/** Why a player was suggested: `same_name_league` is a same-name player on no list of the player's team. */
export type PlayerSuggestionReason = 'earlier_import' | 'same_name' | 'same_name_league';

/**
 * A player anywhere in the league a source player can be matched to: the
 * players the commit accepts (`fn_commit_historical_player_stats`), guest-only
 * identities left out. Label "First Last #J — Team", "— imported" for a player
 * known only through imports.
 */
export interface LeaguePlayerOption {
  playerId: string;
  label: string;
}

export interface ImportPlayerPreview {
  externalPlayerId: string;
  playerName: string;
  jerseyNumber: number | null;
  sourceTeam: string | null;
  hasBatting: boolean;
  hasPitching: boolean;
  /** The players of the team this player's team was put on; empty for a new historical team. */
  options: TeamPlayerOption[];
  /** One of `options` or of the league players, or null for a new player. */
  suggestion: { playerId: string; reason: PlayerSuggestionReason } | null;
}

export interface PreviewResult {
  /** Player and team stat lines earlier imports already put in this league for the same season. */
  alreadyImportedLines: number;
  /**
   * Games in these files with no game id that an earlier import of the season
   * has on the same date against the same opponent: they replace that
   * import's lines for those games, so two different games would count once.
   */
  ambiguousGames: number;
  /** The league stat innings ERA was read by where a file couldn't show its own; sent back with the commit. */
  statInnings: number;
  sourceTeams: SourceTeamPreview[];
  issues: ImportIssue[];
  totals: ImportTotals;
  balanceWarnings: string[];
  teamLineCount: number;
  /** Games from scores files: built (regular season, playoffs, forfeits), not played, left out. */
  gameCounts: GameCounts;
}

export interface CommitResult {
  playerLines: number;
  matchedPlayers: number;
  teamLines: number;
  historicalTeamsCreated: number;
  playersCreated: number;
  games: number;
}

/**
 * A team the import can put a source team on: an app team (`kind: 'team'`) or
 * a league-owned opponent team (`kind: 'opponent'`), a league member or a
 * historical team.
 */
export interface ImportTeamOption {
  id: string;
  name: string;
  kind: 'team' | 'opponent';
}

export interface ImportPortalData {
  league: { id: string; name: string; setupComplete: boolean };
  teams: ImportTeamOption[];
  historicalTeams: ImportTeamOption[];
  batches: ImportBatchSummary[];
}

export interface ImportBatchSummary {
  id: string;
  sourcePlatform: string;
  fileName: string;
  status: string;
  counts: Record<string, unknown>;
  createdAt: string;
  committedAt: string | null;
}

// ── Helpers ──────────────────────────────────────────────────────────────────

interface StoredFile {
  path: string;
  name: string;
}

interface BatchRow {
  id: string;
  league_id: string;
  source_platform: string;
  storage_path: string | null;
  status: string;
  /** What the commit used: `{ files, teams, season }`. Null before a commit. */
  mapping?: unknown;
}

/**
 * Rebuild the league home's rows for an imported season after a commit or an
 * undo. A failure is reported, never returned: the import itself succeeded,
 * and the scheduled rebuild heals the snapshot.
 */
async function rebuildImportedSeason(db: SupabaseClient, leagueId: string, season: string, batchId: string): Promise<void> {
  try {
    await rebuildImportedSeasonSnapshot(db, leagueId, season);
  } catch (err) {
    console.error(`[historical-import] imported season rebuild failed league=${leagueId} season=${season} batch=${batchId}:`, err);
    reportError('league.snapshot', err, { details: { leagueId, season, batchId } });
  }
}

const GENERIC_FAILURE = 'Something went wrong. Please try again.';
const STAT_INNINGS_CHANGED_MESSAGE =
  "The league's stat innings changed since this import was reviewed. Go back and review it again.";

function storageSafeName(name: string): string {
  return name.replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 120) || 'file';
}

function parseStoredFiles(value: string | null): StoredFile[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (f): f is StoredFile =>
        typeof f === 'object' && f !== null && typeof (f as StoredFile).path === 'string' &&
        typeof (f as StoredFile).name === 'string',
    );
  } catch {
    return [];
  }
}

function adapterOrError(platform: string): ServiceResult<HistoricalImportAdapter> {
  const adapter = historicalImportAdapterFor(platform);
  return adapter ? serviceOk(adapter) : serviceError('invalid', 'That source platform is not supported.');
}

async function loadBatch(db: SupabaseClient, batchId: string, leagueId: string): Promise<ServiceResult<BatchRow>> {
  const { data, error } = await db
    .from('import_batches')
    .select('id, league_id, source_platform, storage_path, status, mapping')
    .eq('id', batchId)
    .maybeSingle();
  if (error) {
    console.error(`[historical-import] batch read failed batch=${batchId}:`, error);
    return serviceError('failed', GENERIC_FAILURE);
  }
  const batch = data as BatchRow | null;
  if (!batch || batch.league_id !== leagueId) return serviceError('not_found', 'Import not found.');
  return serviceOk(batch);
}

async function readStoredFiles(
  db: SupabaseClient,
  batch: BatchRow,
): Promise<ServiceResult<HistoricalImportFile[]>> {
  const stored = parseStoredFiles(batch.storage_path);
  if (stored.length === 0) {
    return serviceError('conflict', FILES_GONE_MESSAGE);
  }
  const files: HistoricalImportFile[] = [];
  for (const file of stored) {
    const { data, error } = await db.storage.from(IMPORTS_BUCKET).download(file.path);
    if (error || !data) {
      console.error(`[historical-import] download failed batch=${batch.id} path=${file.path}:`, error);
      return serviceError('failed', GENERIC_FAILURE);
    }
    files.push({ name: file.name, bytes: new Uint8Array(await data.arrayBuffer()) });
  }
  return serviceOk(files);
}

/** An import built from the stored files, and the league stat innings it read ERA by. */
interface BatchBuild {
  build: HistoricalImportBuild;
  statInnings: number;
}

/**
 * Re-read the stored files and build the import from them. Never trusts rows
 * from the browser: preview and commit both start from what was uploaded.
 */
async function buildFromBatch(
  db: SupabaseClient,
  batch: BatchRow,
  includedFiles: string[],
  mappings: Record<string, ColumnMapping>,
  season: HistoricalSeasonContext,
): Promise<ServiceResult<BatchBuild>> {
  const adapterResult = adapterOrError(batch.source_platform);
  if (!adapterResult.ok) return adapterResult;
  const filesResult = await readStoredFiles(db, batch);
  if (!filesResult.ok) return filesResult;

  let parsed;
  try {
    parsed = adapterResult.data.detectAndParse(filesResult.data);
  } catch (err) {
    console.error(`[historical-import] parse failed batch=${batch.id}:`, err);
    return serviceError('invalid', 'The uploaded files could not be read.');
  }
  const known = new Set(parsed.files.map((f) => f.fileName));
  const missing = includedFiles.filter((name) => !known.has(name));
  if (missing.length > 0) return serviceError('invalid', `This import has no file named ${missing[0]}.`);

  // A file's ERA is read per the league's stat innings when its own rows can't show their basis.
  let statInnings: number;
  try {
    statInnings = await loadLeagueStatInnings(db, batch.league_id);
  } catch (err) {
    console.error(`[historical-import] stat innings read failed batch=${batch.id} league=${batch.league_id}:`, err);
    return serviceError('failed', GENERIC_FAILURE);
  }

  const included = parsed.files.filter((f) => includedFiles.includes(f.fileName));
  return serviceOk({
    build: buildHistoricalImport(adapterResult.data, included, mappings, season, statInnings),
    statInnings,
  });
}

/**
 * The teams an import may use: the league's members (app teams and league-owned
 * opponent teams), then its historical teams (`is_historical`, not members).
 * League roster records (`linked_team_id`) and other league-owned opponent
 * teams are never offered.
 */
async function loadLeagueTeams(
  db: SupabaseClient,
  leagueId: string,
): Promise<ServiceResult<ImportTeamLists>> {
  const [membersResult, opponentsResult] = await Promise.all([
    db
      .from('league_members')
      .select('team_id, opponent_team_id, is_active, teams(id, name), opponent_teams(id, name)')
      .eq('league_id', leagueId),
    db.from('opponent_teams').select('id, name, is_historical, linked_team_id').eq('league_id', leagueId).order('name'),
  ]);
  const failure = membersResult.error ?? opponentsResult.error;
  if (failure) {
    console.error(`[historical-import] league teams read failed league=${leagueId}:`, failure);
    return serviceError('failed', GENERIC_FAILURE);
  }
  type TeamRef = { id: string; name: string };
  type MemberRow = {
    is_active?: boolean;
    teams: TeamRef | TeamRef[] | null;
    opponent_teams: TeamRef | TeamRef[] | null;
  };
  const one = (ref: TeamRef | TeamRef[] | null) => (Array.isArray(ref) ? ref[0] : ref) ?? null;
  const teams: ImportTeamOption[] = [];
  const activeAppTeamIds = new Set<string>();
  for (const row of (membersResult.data ?? []) as MemberRow[]) {
    const team = one(row.teams);
    if (team) {
      teams.push({ id: team.id, name: team.name, kind: 'team' });
      if (row.is_active !== false) activeAppTeamIds.add(team.id);
    }
    const opponent = one(row.opponent_teams);
    if (opponent) teams.push({ id: opponent.id, name: opponent.name, kind: 'opponent' });
  }
  teams.sort((a, b) => a.name.localeCompare(b.name));
  const memberIds = new Set(teams.map((t) => t.id));
  type OpponentRow = TeamRef & { is_historical: boolean; linked_team_id: string | null };
  const historicalTeams = ((opponentsResult.data ?? []) as OpponentRow[])
    .filter((t) => t.is_historical && !t.linked_team_id && !memberIds.has(t.id))
    .map((t): ImportTeamOption => ({ id: t.id, name: t.name, kind: 'opponent' }));
  return serviceOk({ teams, historicalTeams, activeAppTeamIds });
}

type ImportTeamLists = {
  teams: ImportTeamOption[];
  historicalTeams: ImportTeamOption[];
  /** App teams whose league membership is active: only their rosters are offered (the database's rule). */
  activeAppTeamIds: Set<string>;
};

/** The target an offered team stands for. */
function optionTarget(option: ImportTeamOption): SubjectTeam {
  return option.kind === 'team'
    ? { kind: 'team', teamId: option.id }
    : { kind: 'opponent', opponentTeamId: option.id };
}

/** The offered team a target points at, if it is still offered. */
function offeredOption(target: SubjectTeam, lists: ImportTeamLists): ImportTeamOption | null {
  if (target.kind === 'team') return lists.teams.find((t) => t.kind === 'team' && t.id === target.teamId) ?? null;
  if (target.kind === 'opponent') {
    return (
      [...lists.teams, ...lists.historicalTeams].find(
        (t) => t.kind === 'opponent' && t.id === target.opponentTeamId,
      ) ?? null
    );
  }
  const key = sourceTeamKey(target.name);
  return lists.historicalTeams.find((t) => sourceTeamKey(t.name) === key) ?? null;
}

interface RememberedTeam {
  sourceTeamKey: string;
  target: SubjectTeam;
}

/** How many earlier completed imports' team choices to read for suggestions. */
const REMEMBERED_BATCH_LIMIT = 100;

/**
 * The team choices earlier completed imports of this league saved, newest
 * first. Only a suggestion, so a failed read is logged and gives none.
 */
async function loadRememberedTeams(
  db: SupabaseClient,
  leagueId: string,
  batchId: string,
): Promise<RememberedTeam[]> {
  const { data, error } = await db
    .from('import_batches')
    .select('mapping')
    .eq('league_id', leagueId)
    .eq('status', 'completed')
    .neq('id', batchId)
    .order('committed_at', { ascending: false })
    .limit(REMEMBERED_BATCH_LIMIT);
  if (error) {
    console.error(`[historical-import] earlier team choices read failed league=${leagueId}:`, error);
    return [];
  }
  const remembered: RememberedTeam[] = [];
  for (const row of (Array.isArray(data) ? data : []) as { mapping: { teams?: unknown } | null }[]) {
    const entries = Array.isArray(row.mapping?.teams) ? row.mapping.teams : [];
    for (const entry of entries as { sourceTeamKey?: unknown; target?: unknown }[]) {
      const target = subjectTeamSchema.safeParse(entry?.target);
      if (typeof entry?.sourceTeamKey === 'string' && target.success) {
        remembered.push({ sourceTeamKey: entry.sourceTeamKey, target: target.data });
      }
    }
  }
  return remembered;
}

function suggestTeam(
  source: SourceTeamSummary,
  lists: ImportTeamLists,
  remembered: RememberedTeam[],
): { suggestion: SubjectTeam; reason: TeamSuggestionReason; similarTeam: ImportTeamOption | null } {
  if (source.key) {
    for (const entry of remembered) {
      if (entry.sourceTeamKey !== source.key) continue;
      const option = offeredOption(entry.target, lists);
      if (option) return { suggestion: optionTarget(option), reason: 'earlier_import', similarTeam: null };
    }
    const sameName = [...lists.teams, ...lists.historicalTeams].find((t) => sourceTeamKey(t.name) === source.key);
    if (sameName) return { suggestion: optionTarget(sameName), reason: 'same_name', similarTeam: null };
  }
  return {
    suggestion: { kind: 'new_historical', name: source.name || 'Unknown team', abbreviation: null },
    reason: 'none',
    similarTeam: source.key ? findSimilarTeam(source.name, lists.teams, lists.historicalTeams) : null,
  };
}

/** Page size for reading the players earlier imports put on a team. */
const LINK_PAGE_SIZE = 1000;

interface TeamPlayer {
  playerId: string;
  firstName: string;
  lastName: string;
  jerseyNumber: number | null;
  onRoster: boolean;
}

type PlayerRef = { id: string; first_name: string | null; last_name: string | null; jersey_number: number | null };

function toTeamPlayer(ref: PlayerRef, onRoster: boolean): TeamPlayer {
  return {
    playerId: ref.id,
    firstName: ref.first_name ?? '',
    lastName: ref.last_name ?? '',
    jerseyNumber: ref.jersey_number,
    onRoster,
  };
}

/** A destination's key in the options map; null for a new historical team, which has no players. */
function destinationKey(target: SubjectTeam): string | null {
  if (target.kind === 'team') return `team:${target.teamId}`;
  if (target.kind === 'opponent') return `opponent:${target.opponentTeamId}`;
  return null;
}

/**
 * The players a destination offers: an active league app team's current roster (active
 * memberships), plus every player an earlier import of this league put on the
 * team (`team_id`, or `opponent_team_id` for a league-owned opponent team).
 */
async function loadTeamPlayers(
  db: SupabaseClient,
  leagueId: string,
  target: SubjectTeam,
  includeRoster: boolean,
): Promise<ServiceResult<TeamPlayer[]>> {
  if (target.kind === 'new_historical') return serviceOk([]);
  const byId = new Map<string, TeamPlayer>();

  if (target.kind === 'team' && includeRoster) {
    const { data, error } = await db
      .from('player_team_memberships')
      .select('player_id, players(id, first_name, last_name, jersey_number)')
      .eq('team_id', target.teamId)
      .eq('is_active', true);
    if (error) {
      console.error(`[historical-import] roster read failed league=${leagueId} team=${target.teamId}:`, error);
      return serviceError('failed', GENERIC_FAILURE);
    }
    for (const row of (data ?? []) as { players: PlayerRef | PlayerRef[] | null }[]) {
      const ref = Array.isArray(row.players) ? row.players[0] : row.players;
      if (ref) byId.set(ref.id, toTeamPlayer(ref, true));
    }
  }

  const [column, teamId] =
    target.kind === 'team' ? ['team_id', target.teamId] : ['opponent_team_id', target.opponentTeamId];
  const linkedIds = new Set<string>();
  for (let from = 0; ; from += LINK_PAGE_SIZE) {
    const { data, error } = await db
      .from('historical_player_game_stats')
      .select('player_id')
      .eq('league_id', leagueId)
      .eq(column, teamId)
      .not('player_id', 'is', null)
      .order('player_id')
      .range(from, from + LINK_PAGE_SIZE - 1);
    if (error) {
      console.error(`[historical-import] imported players read failed league=${leagueId} ${column}=${teamId}:`, error);
      return serviceError('failed', GENERIC_FAILURE);
    }
    const page = (data ?? []) as { player_id: string | null }[];
    for (const row of page) if (row.player_id && !byId.has(row.player_id)) linkedIds.add(row.player_id);
    if (page.length < LINK_PAGE_SIZE) break;
  }

  const ids = Array.from(linkedIds);
  for (let i = 0; i < ids.length; i += ID_CHUNK) {
    const { data, error } = await db
      .from('players')
      .select('id, first_name, last_name, jersey_number')
      .in('id', ids.slice(i, i + ID_CHUNK));
    if (error) {
      console.error(`[historical-import] imported players read failed league=${leagueId} ${column}=${teamId}:`, error);
      return serviceError('failed', GENERIC_FAILURE);
    }
    for (const ref of (data ?? []) as PlayerRef[]) if (!byId.has(ref.id)) byId.set(ref.id, toTeamPlayer(ref, false));
  }

  const players = Array.from(byId.values());
  players.sort((a, b) => a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName));
  return serviceOk(players);
}

/**
 * Each source team's destination from the confirmed team map, checked against
 * the teams the league offers, and the players each destination offers.
 */
async function loadPlayersByTeam(
  db: SupabaseClient,
  leagueId: string,
  sourceTeams: SourceTeamSummary[],
  teamMap: Map<string, SubjectTeam>,
): Promise<ServiceResult<Map<string, TeamPlayer[]>>> {
  const teamsResult = await loadLeagueTeams(db, leagueId);
  if (!teamsResult.ok) return teamsResult;
  const byDestination = new Map<string, TeamPlayer[]>();
  const bySourceTeam = new Map<string, TeamPlayer[]>();
  for (const source of sourceTeams) {
    const target = teamMap.get(source.key);
    if (!target) return serviceError('invalid', `Choose where ${source.name || 'rows with no team'} goes.`);
    if (target.kind !== 'new_historical' && !offeredOption(target, teamsResult.data)) {
      return serviceError('invalid', 'Go back to Teams: a team choice is no longer available.');
    }
    const key = destinationKey(target);
    if (key === null) {
      bySourceTeam.set(source.key, []);
      continue;
    }
    let players = byDestination.get(key);
    if (!players) {
      const includeRoster = target.kind === 'team' && teamsResult.data.activeAppTeamIds.has(target.teamId);
      const loaded = await loadTeamPlayers(db, leagueId, target, includeRoster);
      if (!loaded.ok) return loaded;
      players = loaded.data;
      byDestination.set(key, players);
    }
    bySourceTeam.set(source.key, players);
  }
  return serviceOk(bySourceTeam);
}

type LeaguePlayer = TeamPlayer & { teamName: string | null; importedOnly: boolean };
type GuestFlaggedRef = PlayerRef & { is_guest_only?: boolean | null };

function oneRef<T>(ref: T | T[] | null | undefined): T | null {
  return (Array.isArray(ref) ? ref[0] : ref) ?? null;
}

/**
 * Every row of a list read, paging with `.range` (the read must order by a
 * unique column so no row is skipped or repeated).
 */
async function readPages<T>(
  read: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>,
  what: string,
): Promise<ServiceResult<T[]>> {
  const rows: T[] = [];
  for (let from = 0; ; from += LINK_PAGE_SIZE) {
    const { data, error } = await read(from, from + LINK_PAGE_SIZE - 1);
    if (error) {
      console.error(`[historical-import] ${what} read failed:`, error);
      return serviceError('failed', GENERIC_FAILURE);
    }
    const page = (Array.isArray(data) ? data : []) as T[];
    rows.push(...page);
    if (page.length < LINK_PAGE_SIZE) return serviceOk(rows);
  }
}

/** Every distinct non-null `player_id` a paged read returns. */
async function readPlayerIds(
  read: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>,
  what: string,
): Promise<ServiceResult<Set<string>>> {
  const rows = await readPages<{ player_id: string | null }>(read, what);
  if (!rows.ok) return rows;
  return serviceOk(new Set(rows.data.flatMap((row) => (row.player_id ? [row.player_id] : []))));
}

/**
 * Every player a source player may be matched to across the league, the same
 * set the commit function accepts: the league's `league_players`, players on
 * the active roster of an active member app team, and players the league's
 * imports know (linked under `service`, or on its imported stat rows).
 * Guest-only identities are left out.
 */
async function loadLeaguePlayers(
  db: SupabaseClient,
  leagueId: string,
  service: string,
): Promise<ServiceResult<Map<string, LeaguePlayer>>> {
  const teamsResult = await loadLeagueTeams(db, leagueId);
  if (!teamsResult.ok) return teamsResult;
  const teamNames = new Map(teamsResult.data.teams.filter((t) => t.kind === 'team').map((t) => [t.id, t.name]));
  const byId = new Map<string, LeaguePlayer>();
  const add = (ref: GuestFlaggedRef, teamName: string | null, importedOnly: boolean) => {
    if (ref.is_guest_only) return;
    const existing = byId.get(ref.id);
    if (existing) {
      if (!existing.teamName && teamName) existing.teamName = teamName;
      existing.importedOnly &&= importedOnly;
      return;
    }
    byId.set(ref.id, { ...toTeamPlayer(ref, false), teamName, importedOnly });
  };
  const refColumns = 'players(id, first_name, last_name, jersey_number, is_guest_only)';

  type RefRow = { team_id?: string | null; players: GuestFlaggedRef | GuestFlaggedRef[] | null };
  const activeTeamIds = Array.from(teamsResult.data.activeAppTeamIds);
  if (activeTeamIds.length > 0) {
    const rosters = await readPages<RefRow>(
      (from, to) =>
        db
          .from('player_team_memberships')
          .select(`team_id, player_id, ${refColumns}`)
          .in('team_id', activeTeamIds)
          .eq('is_active', true)
          .order('id')
          .range(from, to),
      `league rosters league=${leagueId}`,
    );
    if (!rosters.ok) return rosters;
    const rows = rosters.data.sort((a, b) =>
      (teamNames.get(a.team_id ?? '') ?? '').localeCompare(teamNames.get(b.team_id ?? '') ?? ''),
    );
    for (const row of rows) {
      const ref = oneRef(row.players);
      if (ref) add(ref, teamNames.get(row.team_id ?? '') ?? null, false);
    }
  }

  const registered = await readPages<RefRow>(
    (from, to) =>
      db
        .from('league_players')
        .select(`player_id, ${refColumns}`)
        .eq('league_id', leagueId)
        .order('player_id')
        .range(from, to),
    `league players league=${leagueId}`,
  );
  if (!registered.ok) return registered;
  for (const row of registered.data) {
    const ref = oneRef(row.players);
    if (ref) add(ref, null, false);
  }

  const [imported, linked] = await Promise.all([
    readPlayerIds(
      (from, to) =>
        db
          .from('historical_player_game_stats')
          .select('player_id')
          .eq('league_id', leagueId)
          .not('player_id', 'is', null)
          .order('player_id')
          .range(from, to),
      `imported league players league=${leagueId}`,
    ),
    readPlayerIds(
      (from, to) =>
        db.from('player_external_ids').select('player_id').eq('service', service).order('player_id').range(from, to),
      `linked league players service=${service}`,
    ),
  ]);
  if (!imported.ok) return imported;
  if (!linked.ok) return linked;
  const unknown = Array.from(new Set([...imported.data, ...linked.data])).filter((id) => !byId.has(id));
  for (let i = 0; i < unknown.length; i += ID_CHUNK) {
    const { data, error } = await db
      .from('players')
      .select('id, first_name, last_name, jersey_number, is_guest_only')
      .in('id', unknown.slice(i, i + ID_CHUNK));
    if (error) {
      console.error(`[historical-import] imported league players read failed league=${leagueId}:`, error);
      return serviceError('failed', GENERIC_FAILURE);
    }
    for (const ref of (data ?? []) as GuestFlaggedRef[]) add(ref, null, true);
  }
  return serviceOk(byId);
}

function leaguePlayerLabel(player: LeaguePlayer): string {
  const name = `${player.firstName} ${player.lastName}`.trim();
  const number = player.jerseyNumber === null ? '' : ` #${player.jerseyNumber}`;
  const where = player.teamName ?? (player.importedOnly ? 'imported' : null);
  return `${name}${number}${where ? ` — ${where}` : ''}`;
}

function byName(a: TeamPlayer, b: TeamPlayer): number {
  return a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName);
}

function teamPlayerLabel(player: TeamPlayer): string {
  const name = `${player.firstName} ${player.lastName}`.trim();
  const number = player.jerseyNumber === null ? '' : ` #${player.jerseyNumber}`;
  return `${name}${number}${player.onRoster ? ' (roster)' : ''}`;
}

/** Each source player's first line, which carries their name and number. */
function firstLines(build: HistoricalImportBuild): Map<string, ImportedPlayerLine> {
  const lines = new Map<string, ImportedPlayerLine>();
  for (const line of build.playerLines) if (!lines.has(line.externalPlayerId)) lines.set(line.externalPlayerId, line);
  return lines;
}

/**
 * The players a source player may be matched to: those of every team their
 * lines are on. A source PlayerID names one person even when they changed
 * teams, so one decision covers all of their lines.
 */
function offeredPlayers(
  build: HistoricalImportBuild,
  bySourceTeam: Map<string, TeamPlayer[]>,
): Map<string, { players: TeamPlayer[]; teamNames: string[] }> {
  const offered = new Map<string, { players: TeamPlayer[]; teamNames: string[]; keys: Set<string> }>();
  for (const line of build.playerLines) {
    let entry = offered.get(line.externalPlayerId);
    if (!entry) {
      entry = { players: [], teamNames: [], keys: new Set() };
      offered.set(line.externalPlayerId, entry);
    }
    if (entry.keys.has(line.sourceTeamKey)) continue;
    entry.keys.add(line.sourceTeamKey);
    if (line.sourceTeam) entry.teamNames.push(line.sourceTeam);
    for (const player of bySourceTeam.get(line.sourceTeamKey) ?? []) {
      if (!entry.players.some((p) => p.playerId === player.playerId)) entry.players.push(player);
    }
  }
  for (const entry of offered.values()) {
    entry.players.sort((a, b) => a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName));
  }
  return offered;
}

/** Players an earlier import of this platform matched these source ids to. */
async function loadEarlierMatches(
  db: SupabaseClient,
  service: string,
  externalIds: string[],
): Promise<ServiceResult<Map<string, string>>> {
  const links = new Map<string, string>();
  for (let i = 0; i < externalIds.length; i += ID_CHUNK) {
    const chunk = externalIds.slice(i, i + ID_CHUNK);
    const { data, error } = await db
      .from('player_external_ids')
      .select('external_id, player_id')
      .eq('service', service)
      .in('external_id', chunk);
    if (error) {
      console.error(`[historical-import] earlier matches read failed service=${service}:`, error);
      return serviceError('failed', GENERIC_FAILURE);
    }
    for (const row of (data ?? []) as { external_id: string; player_id: string }[]) {
      links.set(row.external_id, row.player_id);
    }
  }
  return serviceOk(links);
}

const FILES_GONE_MESSAGE = "This import's files are gone. Upload them again.";
const ALREADY_COMMITTED_MESSAGE = 'This import already went through. Check Import history before importing again.';
const NOT_COMMITTABLE_MESSAGE = 'This import was undone or can no longer be committed. Start a new one.';
const COMMIT_OUTCOME_UNKNOWN_MESSAGE =
  'This import may have gone through even though the reply was lost. Check Import history before importing again.';

function pgErrorResult<T>(message: string): ServiceResult<T> {
  if (message.startsWith('FORBIDDEN')) return serviceError('forbidden', 'You cannot import data for this league.');
  if (message.startsWith('LEAGUE_NOT_SET_UP')) return serviceError('conflict', LEAGUE_NOT_SET_UP_MESSAGE);
  // A retry after a lost reply finds the batch completed: the first try went through.
  if (message.startsWith('BATCH_NOT_COMMITTABLE:completed')) return serviceError('conflict', ALREADY_COMMITTED_MESSAGE);
  if (message.startsWith('BATCH_NOT_COMMITTABLE')) return serviceError('conflict', NOT_COMMITTABLE_MESSAGE);
  // expire_import_uploads closed the batch after its files were read.
  if (message.startsWith('BATCH_UPLOAD_EXPIRED')) return serviceError('conflict', FILES_GONE_MESSAGE);
  if (message.startsWith('TEAM_NOT_IN_LEAGUE')) return serviceError('invalid', "A chosen team isn't in this league.");
  if (message.startsWith('TEAM_NOT_MAPPED')) return serviceError('invalid', 'Choose a team for every team in the files.');
  if (message.startsWith('PLAYER_NOT_IN_LEAGUE')) return serviceError('invalid', "A matched player isn't in this league.");
  return serviceError('failed', GENERIC_FAILURE);
}

/**
 * Whether a manifest write that answered with an error landed anyway (the
 * response, not the write, may have been lost): re-read the batch.
 */
async function manifestWriteOutcome(
  db: SupabaseClient,
  batchId: string,
  manifest: string,
): Promise<'written' | 'unwritten' | 'unknown'> {
  const { data, error } = await db.from('import_batches').select('storage_path').eq('id', batchId).maybeSingle();
  if (error) {
    console.error(`[historical-import] manifest check failed batch=${batchId}:`, error);
    return 'unknown';
  }
  return (data as { storage_path: string | null } | null)?.storage_path === manifest ? 'written' : 'unwritten';
}

// ── Services ─────────────────────────────────────────────────────────────────

/** The league's teams and earlier imports, for the portal page. */
export async function loadImportPortal(
  db: SupabaseClient,
  actorUserId: string,
  leagueId: string,
): Promise<ServiceResult<ImportPortalData>> {
  const access = await authorizeImportActor(db, actorUserId, leagueId);
  if (!access.ok) return access;

  const [teamsResult, batchesResult] = await Promise.all([
    loadLeagueTeams(db, leagueId),
    db
      .from('import_batches')
      .select('id, source_platform, file_name, status, counts, created_at, committed_at')
      .eq('league_id', leagueId)
      .order('created_at', { ascending: false })
      .limit(50),
  ]);
  if (!teamsResult.ok) return teamsResult;
  if (batchesResult.error) {
    console.error(`[historical-import] batches read failed league=${leagueId}:`, batchesResult.error);
    return serviceError('failed', GENERIC_FAILURE);
  }
  type Row = {
    id: string;
    source_platform: string;
    file_name: string;
    status: string;
    counts: Record<string, unknown> | null;
    created_at: string;
    committed_at: string | null;
  };
  return serviceOk({
    league: access.data.league,
    teams: teamsResult.data.teams,
    historicalTeams: teamsResult.data.historicalTeams,
    batches: ((batchesResult.data ?? []) as Row[]).map((b) => ({
      id: b.id,
      sourcePlatform: b.source_platform,
      fileName: b.file_name,
      status: b.status,
      counts: b.counts ?? {},
      createdAt: b.created_at,
      committedAt: b.committed_at,
    })),
  });
}

export interface ImportLeagueOption {
  id: string;
  name: string;
  /** Only a league that finished setup takes history. */
  setupComplete: boolean;
}

/** Leagues read per request; under the API's row cap. */
const LEAGUE_PAGE_SIZE = 500;

/**
 * The leagues the actor may import into, for the wizard's league choice:
 * every league for a platform admin, else the leagues they hold an active
 * league admin seat in. `seatsOnly` keeps to the seat leagues even for a
 * platform admin, for the league admin route, which opens only those.
 */
export async function listImportLeagues(
  db: SupabaseClient,
  actorUserId: string,
  options: { seatsOnly?: boolean } = {},
): Promise<ServiceResult<ImportLeagueOption[]>> {
  let everyLeague = false;
  if (!options.seatsOnly) {
    const { data: profile, error: profileError } = await db
      .from('user_profiles')
      .select('is_platform_admin')
      .eq('id', actorUserId)
      .maybeSingle();
    if (profileError) {
      console.error(`[historical-import] profile read failed actor=${actorUserId}:`, profileError);
      return serviceError('failed', GENERIC_FAILURE);
    }
    everyLeague = (profile as { is_platform_admin?: boolean } | null)?.is_platform_admin === true;
  }

  let leagueIds: string[] | null = null;
  if (!everyLeague) {
    const { data: seats, error: seatError } = await db
      .from('league_staff')
      .select('league_id')
      .eq('user_id', actorUserId)
      .eq('is_active', true)
      .eq('role', 'league_admin');
    if (seatError) {
      console.error(`[historical-import] seats read failed actor=${actorUserId}:`, seatError);
      return serviceError('failed', GENERIC_FAILURE);
    }
    leagueIds = Array.from(new Set(((seats ?? []) as { league_id: string }[]).map((r) => r.league_id)));
    if (leagueIds.length === 0) return serviceOk([]);
  }

  // Paged in a stable order (name, then id for leagues with the same name),
  // so a platform with more leagues than one response holds lists them all.
  type LeagueRow = { id: string; name: string; setup_completed_at: string | null };
  const leagues: ImportLeagueOption[] = [];
  for (let from = 0; ; from += LEAGUE_PAGE_SIZE) {
    let query = db.from('leagues').select('id, name, setup_completed_at').order('name').order('id');
    if (leagueIds) query = query.in('id', leagueIds);
    const { data, error } = await query.range(from, from + LEAGUE_PAGE_SIZE - 1);
    if (error) {
      console.error(`[historical-import] leagues read failed actor=${actorUserId} from=${from}:`, error);
      return serviceError('failed', GENERIC_FAILURE);
    }
    const page = (data ?? []) as LeagueRow[];
    for (const league of page) {
      leagues.push({ id: league.id, name: league.name, setupComplete: league.setup_completed_at !== null });
    }
    if (page.length < LEAGUE_PAGE_SIZE) break;
  }
  return serviceOk(leagues);
}

/**
 * Phase A: store the uploaded files, classify each one and propose its column
 * mapping. The batch row holds the files' paths so preview and commit re-read
 * them from storage.
 */
export async function analyzeHistoricalImport(
  db: SupabaseClient,
  actorUserId: string,
  input: { leagueId: unknown; sourcePlatform: unknown; files: HistoricalImportFile[] },
): Promise<ServiceResult<AnalyzeResult>> {
  const parsed = analyzeImportInputSchema.safeParse({
    leagueId: input.leagueId,
    sourcePlatform: input.sourcePlatform,
  });
  if (!parsed.success) return invalidInput(parsed.error);
  const { leagueId, sourcePlatform } = parsed.data;

  const access = await authorizeImportActor(db, actorUserId, leagueId);
  if (!access.ok) return access;
  const unready = refuseUnreadyLeague(access.data);
  if (unready) return unready;

  const files = input.files;
  if (files.length === 0) return serviceError('invalid', 'Choose at least one file.');
  if (files.length > MAX_IMPORT_FILES) return serviceError('invalid', `Upload at most ${MAX_IMPORT_FILES} files at a time.`);
  const totalBytes = files.reduce((sum, f) => sum + (typeof f.bytes === 'string' ? f.bytes.length : f.bytes.byteLength), 0);
  if (totalBytes > MAX_IMPORT_BYTES) return serviceError('invalid', 'These files are too large to import at once. Upload one season at a time.');
  const names = files.map((f) => f.name);
  if (new Set(names).size !== names.length) return serviceError('invalid', 'Two files have the same name. Rename one and try again.');

  const adapterResult = adapterOrError(sourcePlatform);
  if (!adapterResult.ok) return adapterResult;
  const adapter = adapterResult.data;

  let parsedSource;
  try {
    parsedSource = adapter.detectAndParse(files);
  } catch (err) {
    console.error(`[historical-import] parse failed league=${leagueId} actor=${actorUserId}:`, err);
    return serviceError('invalid', 'The files could not be read. Check that they are CSV exports.');
  }
  if (parsedSource.files.length === 0) {
    const reason = parsedSource.skippedFiles[0]?.reason ?? 'No importable data was found.';
    return serviceError('invalid', `Nothing to import: ${reason}`);
  }

  const { data: batch, error: batchError } = await db
    .from('import_batches')
    .insert({
      league_id: leagueId,
      source_platform: sourcePlatform,
      file_name: names.join(', ').slice(0, 500),
      status: 'analyzing',
      created_by: actorUserId,
    })
    .select('id')
    .single();
  // The league's setup was cleared after the check above: the trigger refuses.
  if (batchError?.message?.startsWith('LEAGUE_NOT_SET_UP')) {
    return serviceError('conflict', LEAGUE_NOT_SET_UP_MESSAGE);
  }
  if (batchError || !batch) {
    reportError('service.failed', batchError ?? new Error('no batch row'), {
      userId: actorUserId,
      details: { area: 'historical-import.analyze', leagueId },
    });
    return serviceError('failed', GENERIC_FAILURE);
  }
  const batchId = (batch as { id: string }).id;

  const stored: StoredFile[] = [];
  for (const [index, file] of files.entries()) {
    const path = `${leagueId}/${batchId}/${index}-${storageSafeName(file.name)}`;
    const { error: uploadError } = await db.storage
      .from(IMPORTS_BUCKET)
      .upload(path, file.bytes, { upsert: true, contentType: 'text/csv' });
    if (uploadError) {
      reportError('service.failed', uploadError, {
        userId: actorUserId,
        details: { area: 'historical-import.upload', leagueId, batchId },
      });
      await db.from('import_batches').update({ status: 'failed', storage_path: JSON.stringify(stored) }).eq('id', batchId);
      return serviceError('failed', 'The files could not be saved. Please try again.');
    }
    stored.push({ path, name: file.name });
  }

  const fileResults: AnalyzedFile[] = parsedSource.files.map((file) => ({
    fileName: file.fileName,
    category: file.category,
    statKind: file.statKind,
    rowCount: file.rows.length,
    columns: file.columns,
    proposedMapping: autoDetectMapping(file.columns, adapter.aliasesFor(file.category, file.statKind)),
    sampleRows: file.rows.slice(0, SAMPLE_ROWS),
  }));

  const manifest = JSON.stringify(stored);
  const { error: updateError } = await db
    .from('import_batches')
    .update({
      storage_path: manifest,
      status: 'previewed',
      detected_categories: parsedSource.detectedCategories,
      mapping: Object.fromEntries(fileResults.map((f) => [f.fileName, f.proposedMapping])),
    })
    .eq('id', batchId);
  if (updateError) {
    reportError('service.failed', updateError, {
      userId: actorUserId,
      details: { area: 'historical-import.manifest', leagueId, batchId },
    });
    const outcome = await manifestWriteOutcome(db, batchId, manifest);
    if (outcome === 'unwritten') {
      // The batch doesn't point at the files, so they would be orphaned:
      // remove them and leave the batch failed. The admin uploads again.
      const { error: removeError } = await db.storage.from(IMPORTS_BUCKET).remove(stored.map((f) => f.path));
      if (removeError) console.error(`[historical-import] upload cleanup failed batch=${batchId}:`, removeError);
      await db.from('import_batches').update({ status: 'failed' }).eq('id', batchId);
    }
    // 'unknown' keeps the files: the batch may point at them.
    if (outcome !== 'written') return serviceError('failed', 'The files could not be saved. Please try again.');
  }

  return serviceOk({
    batchId,
    files: fileResults,
    skippedFiles: parsedSource.skippedFiles,
    fieldOptions: {
      rosters: adapter.fieldOptions('rosters'),
      player_stats: adapter.fieldOptions('player_stats'),
      team_stats: adapter.fieldOptions('team_stats'),
      game_scores: adapter.fieldOptions('game_scores'),
    },
    seasonGuess: guessSeasonFromFileNames(names),
  });
}

/**
 * Build the import from the confirmed mappings: the teams the files name (with
 * a suggested league team for each), the players (with a suggested match),
 * data checks and league totals. Writes nothing.
 */
export async function previewHistoricalImport(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<PreviewResult>> {
  const parsed = previewImportInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const input = parsed.data;

  const access = await authorizeImportActor(db, actorUserId, input.leagueId);
  if (!access.ok) return access;
  const unready = refuseUnreadyLeague(access.data);
  if (unready) return unready;
  const batchResult = await loadBatch(db, input.batchId, input.leagueId);
  if (!batchResult.ok) return batchResult;
  const batch = batchResult.data;

  const buildResult = await buildFromBatch(db, batch, input.includedFiles, input.mappings, input.seasonContext);
  if (!buildResult.ok) return buildResult;
  const { build, statInnings } = buildResult.data;

  // Earlier imports of the same season, by the season name the league pages
  // use, so "Summer" (2009) and "Summer 2009" are one season.
  let earlierBatchIds: string[];
  try {
    const seasonName = importedSeasonName(input.seasonContext.seasonLabel, input.seasonContext.seasonYear);
    earlierBatchIds = (await completedSeasonBatchIds(db, input.leagueId, seasonName)).filter((id) => id !== batch.id);
  } catch (err) {
    console.error(`[historical-import] earlier imports read failed batch=${batch.id}:`, err);
    return serviceError('failed', GENERIC_FAILURE);
  }
  // Lines those imports wrote: player, team or game.
  const countEarlier = async (
    table: 'historical_player_game_stats' | 'historical_team_game_stats' | 'historical_games',
  ) =>
    earlierBatchIds.length === 0
      ? { count: 0, error: null }
      : db.from(table).select('id', { count: 'exact', head: true }).eq('league_id', input.leagueId).in('batch_id', earlierBatchIds);
  const [teamsResult, earlierPlayers, earlierTeams, earlierScores, remembered] = await Promise.all([
    loadLeagueTeams(db, input.leagueId),
    countEarlier('historical_player_game_stats'),
    countEarlier('historical_team_game_stats'),
    countEarlier('historical_games'),
    loadRememberedTeams(db, input.leagueId, batch.id),
  ]);
  if (!teamsResult.ok) return teamsResult;
  const earlierError = earlierPlayers.error ?? earlierTeams.error ?? earlierScores.error;
  if (earlierError) {
    console.error(`[historical-import] earlier season read failed batch=${batch.id}:`, earlierError);
    return serviceError('failed', GENERIC_FAILURE);
  }

  // Games with no game id that an earlier import of the season already has.
  let ambiguousGames = 0;
  const gameLines = [...build.playerLines, ...build.teamLines];
  const dates = idlessGameDates(gameLines);
  if (dates.length > 0 && (earlierPlayers.count ?? 0) + (earlierTeams.count ?? 0) > 0) {
    const earlierGames = (table: 'historical_player_game_stats' | 'historical_team_game_stats') =>
      readAllPages<{ game_date: string | null; opponent_label: string | null }>(
        (from, to) =>
          db
            .from(table)
            .select('id, game_date, opponent_label')
            .eq('league_id', input.leagueId)
            .in('batch_id', earlierBatchIds)
            .is('external_game_id', null)
            .eq('is_season_summary', false)
            .in('game_date', dates)
            .order('id')
            .range(from, to),
        table,
        input.leagueId,
        input.seasonContext.seasonLabel,
      );
    try {
      const [players, teams] = await Promise.all([earlierGames('historical_player_game_stats'), earlierGames('historical_team_game_stats')]);
      ambiguousGames = ambiguousGameCount(gameLines, [...players, ...teams]);
    } catch (err) {
      console.error(`[historical-import] earlier games read failed batch=${batch.id}:`, err);
      return serviceError('failed', GENERIC_FAILURE);
    }
  }

  const totals = summarizeImportTotals(build.playerLines, build.coverage);
  return serviceOk({
    // Only earlier lines of the kinds this import writes would be a second copy.
    alreadyImportedLines:
      (build.playerLines.length > 0 ? (earlierPlayers.count ?? 0) : 0) +
      (build.teamLines.length > 0 ? (earlierTeams.count ?? 0) : 0) +
      (build.gameLines.length > 0 ? (earlierScores.count ?? 0) : 0),
    ambiguousGames,
    statInnings,
    sourceTeams: build.sourceTeams.map((team) => {
      const { suggestion, reason, similarTeam } = suggestTeam(team, teamsResult.data, remembered);
      return { ...team, suggestion, suggestionReason: reason, similarTeam };
    }),
    issues: build.issues,
    totals,
    balanceWarnings: totalsBalanceWarnings(totals),
    teamLineCount: build.teamLines.length,
    gameCounts: build.gameCounts,
  });
}

/**
 * After the teams are confirmed: each source player with the players of the
 * team their team was put on (`loadTeamPlayers`), and a suggestion: the
 * player an earlier import of this league linked them to, when offered, else
 * the one offered player with the same name (`findSameNamePlayer`), else none
 * (a new player). Writes nothing.
 */
export async function previewImportPlayers(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ players: ImportPlayerPreview[]; leaguePlayers: LeaguePlayerOption[] }>> {
  const parsed = previewImportPlayersInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const input = parsed.data;

  const access = await authorizeImportActor(db, actorUserId, input.leagueId);
  if (!access.ok) return access;
  const unready = refuseUnreadyLeague(access.data);
  if (unready) return unready;
  const batchResult = await loadBatch(db, input.batchId, input.leagueId);
  if (!batchResult.ok) return batchResult;
  const batch = batchResult.data;

  const buildResult = await buildFromBatch(db, batch, input.includedFiles, input.mappings, input.seasonContext);
  if (!buildResult.ok) return buildResult;
  const { build } = buildResult.data;

  const playersResult = await loadPlayersByTeam(
    db,
    input.leagueId,
    build.sourceTeams,
    new Map(input.teamMap.map((entry) => [entry.sourceTeamKey, entry.target])),
  );
  if (!playersResult.ok) return playersResult;
  const lines = firstLines(build);
  const offered = offeredPlayers(build, playersResult.data);
  const service = `${batch.source_platform}:${batch.league_id}`;
  const linksResult = await loadEarlierMatches(db, service, Array.from(lines.keys()));
  if (!linksResult.ok) return linksResult;
  const leagueResult = await loadLeaguePlayers(db, input.leagueId, service);
  if (!leagueResult.ok) return leagueResult;
  const leaguePlayers = Array.from(leagueResult.data.values()).sort(byName);

  const previews = new Map<string, ImportPlayerPreview>();
  for (const line of build.playerLines) {
    const existing = previews.get(line.externalPlayerId);
    if (existing) {
      existing.hasBatting ||= Boolean(line.batting);
      existing.hasPitching ||= Boolean(line.pitching);
      continue;
    }
    const { players: teamPlayers, teamNames } = offered.get(line.externalPlayerId) ?? { players: [], teamNames: [] };
    const linkedId = linksResult.data.get(line.externalPlayerId);
    const linked =
      teamPlayers.find((p) => p.playerId === linkedId) ?? (linkedId ? leagueResult.data.get(linkedId) : undefined);
    const sameName = linked ? null : findSameNamePlayer(line, teamPlayers);
    // Elsewhere in the league only when the team has nobody of that name and
    // the league exactly one: a tie (even one a jersey would break, since a
    // player's number changes) is the admin's to settle in the search.
    const leagueSameName =
      linked || sameName || sameNamePlayers(line, teamPlayers).length > 0
        ? []
        : sameNamePlayers(
            line,
            leaguePlayers.filter((p) => !teamPlayers.some((t) => t.playerId === p.playerId)),
          );
    const sameNameInLeague = leagueSameName.length === 1 ? leagueSameName[0] : null;
    previews.set(line.externalPlayerId, {
      externalPlayerId: line.externalPlayerId,
      playerName: line.playerName,
      jerseyNumber: line.jerseyNumber,
      sourceTeam: teamNames.length > 0 ? teamNames.join(', ') : null,
      hasBatting: Boolean(line.batting),
      hasPitching: Boolean(line.pitching),
      options: teamPlayers.map((p) => ({ playerId: p.playerId, label: teamPlayerLabel(p) })),
      suggestion: linked
        ? { playerId: linked.playerId, reason: 'earlier_import' }
        : sameName
          ? { playerId: sameName.playerId, reason: 'same_name' }
          : sameNameInLeague
            ? { playerId: sameNameInLeague.playerId, reason: 'same_name_league' }
            : null,
    });
  }
  dropSharedLeagueSuggestions(previews);
  return serviceOk({
    players: Array.from(previews.values()),
    leaguePlayers: leaguePlayers.map((p) => ({ playerId: p.playerId, label: leaguePlayerLabel(p) })),
  });
}

/**
 * A league player suggested by name alone to a source player while any other
 * row of this import is also suggested that player (by any reason): two
 * different people would land on one record, so the league-wide one is dropped.
 */
function dropSharedLeagueSuggestions(previews: Map<string, ImportPlayerPreview>): void {
  const counts = new Map<string, number>();
  for (const preview of previews.values()) {
    if (!preview.suggestion) continue;
    counts.set(preview.suggestion.playerId, (counts.get(preview.suggestion.playerId) ?? 0) + 1);
  }
  for (const preview of previews.values()) {
    if (preview.suggestion?.reason === 'same_name_league' && (counts.get(preview.suggestion.playerId) ?? 0) > 1) {
      preview.suggestion = null;
    }
  }
}

interface ResolvedTeam {
  teamId: string | null;
  opponentTeamId: string | null;
}

/** Turn each source team's target into a team or historical team id, creating new ones. */
async function resolveTeamTargets(
  db: SupabaseClient,
  actorUserId: string,
  leagueId: string,
  sourceTeams: SourceTeamSummary[],
  teamMap: Map<string, SubjectTeam>,
): Promise<ServiceResult<{ byKey: Map<string, ResolvedTeam>; created: number }>> {
  const teamsResult = await loadLeagueTeams(db, leagueId);
  if (!teamsResult.ok) return teamsResult;
  // New historical teams reuse a historical team of the same name, never a
  // league member or roster record.
  const historicalByKey = new Map(teamsResult.data.historicalTeams.map((t) => [sourceTeamKey(t.name), t.id]));

  const byKey = new Map<string, ResolvedTeam>();
  let created = 0;
  for (const source of sourceTeams) {
    const target = teamMap.get(source.key);
    const label = source.name || 'rows with no team';
    if (!target) return serviceError('invalid', `Choose where ${label} goes.`);

    if (target.kind === 'team' || target.kind === 'opponent') {
      if (!offeredOption(target, teamsResult.data)) {
        return serviceError('invalid', `The team chosen for ${label} isn't in this league.`);
      }
      byKey.set(
        source.key,
        target.kind === 'team'
          ? { teamId: target.teamId, opponentTeamId: null }
          : { teamId: null, opponentTeamId: target.opponentTeamId },
      );
      continue;
    }

    // A new historical team; reuse one of the same name (a retry, or two
    // source teams sent to the same new team).
    const nameKey = sourceTeamKey(target.name);
    let opponentTeamId = historicalByKey.get(nameKey) ?? null;
    if (!opponentTeamId) {
      const { data, error } = await db.rpc('fn_create_historical_opponent_team', {
        p_league_id: leagueId,
        p_name: target.name,
        p_abbrev: target.abbreviation ?? null,
        p_actor: actorUserId,
      });
      if (error || !data) {
        if (error) console.error(`[historical-import] create team failed league=${leagueId}:`, error);
        return pgErrorResult(error?.message ?? '');
      }
      opponentTeamId = (data as { id: string }).id;
      historicalByKey.set(nameKey, opponentTeamId);
      created += 1;
    }
    byKey.set(source.key, { teamId: null, opponentTeamId });
  }
  return serviceOk({ byKey, created });
}

/** One key per destination a team map entry names; null when the entry is missing. */
function targetKey(target: SubjectTeam | undefined): string | null {
  if (!target) return null;
  if (target.kind === 'team') return `team:${target.teamId}`;
  if (target.kind === 'opponent') return `opponent:${target.opponentTeamId}`;
  return `new:${sourceTeamKey(target.name)}`;
}

/**
 * Refuses an import where a game's two teams land on one team (two source
 * teams put on the same destination that play each other): the game would
 * record a team playing itself.
 */
function gamePutOnOneTeam(
  games: ImportedGame[],
  destinationOf: (sourceTeamKey: string) => string | null,
): ServiceResult<never> | null {
  for (const game of games) {
    const home = destinationOf(game.home.sourceTeamKey);
    if (home === null || home !== destinationOf(game.away.sourceTeamKey)) continue;
    return serviceError(
      'invalid',
      `${game.away.sourceTeam} and ${game.home.sourceTeam} were put on the same team. Choose different teams for them.`,
    );
  }
  return null;
}

/**
 * Phase B: write the import. Re-reads the stored files, rebuilds the lines
 * with the confirmed mappings, puts each team where the admin chose and each
 * player's stats on the matched player (or under the source name). New
 * historical teams are created first; the stat rows and the batch's
 * completion are then one transaction (`fn_commit_historical_import`), so a
 * failure writes nothing and the batch can be committed again.
 */
export async function commitHistoricalImport(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<CommitResult>> {
  const parsed = commitImportInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const input = parsed.data;

  const access = await authorizeImportActor(db, actorUserId, input.leagueId);
  if (!access.ok) return access;
  const unready = refuseUnreadyLeague(access.data);
  if (unready) return unready;
  const batchResult = await loadBatch(db, input.batchId, input.leagueId);
  if (!batchResult.ok) return batchResult;
  const batch = batchResult.data;
  if (batch.status === 'completed') return serviceError('conflict', ALREADY_COMMITTED_MESSAGE);
  if (batch.status !== 'previewed' && batch.status !== 'failed') {
    return serviceError('conflict', NOT_COMMITTABLE_MESSAGE);
  }

  const buildResult = await buildFromBatch(db, batch, input.includedFiles, input.mappings, input.seasonContext);
  if (!buildResult.ok) return buildResult;
  const { build, statInnings } = buildResult.data;
  if (input.statInnings !== undefined && input.statInnings !== statInnings) {
    return serviceError('conflict', STAT_INNINGS_CHANGED_MESSAGE);
  }
  if (build.playerLines.length === 0 && build.teamLines.length === 0 && build.gameLines.length === 0) {
    return serviceError('invalid', 'The chosen files have no rows to import.');
  }

  const teamMap = new Map(input.teamMap.map((entry) => [entry.sourceTeamKey, entry.target]));
  // Checked before any historical team is created, then again on the resolved teams.
  const plannedSameTeam = gamePutOnOneTeam(build.gameLines, (key) => targetKey(teamMap.get(key)));
  if (plannedSameTeam) return plannedSameTeam;
  const decisions = new Map(input.reconciliation.map((d) => [d.externalPlayerId, d]));
  // A match must be one of the players its player's team offers, or a league player.
  if (input.reconciliation.some((d) => d.action === 'match')) {
    const playersResult = await loadPlayersByTeam(db, input.leagueId, build.sourceTeams, teamMap);
    if (!playersResult.ok) return playersResult;
    const offered = offeredPlayers(build, playersResult.data);
    const offMatches = input.reconciliation.filter(
      (d): d is Extract<typeof d, { action: 'match' }> =>
        d.action === 'match' &&
        !(offered.get(d.externalPlayerId)?.players ?? []).some((p) => p.playerId === d.playerId),
    );
    if (offMatches.length > 0) {
      const leagueResult = await loadLeaguePlayers(db, input.leagueId, `${batch.source_platform}:${batch.league_id}`);
      if (!leagueResult.ok) return leagueResult;
      if (offMatches.some((d) => !leagueResult.data.has(d.playerId))) {
        return serviceError('invalid', "A matched player isn't in this league.");
      }
    }
  }

  // Historical teams are created first (reused by name, so a retry makes no
  // duplicates); everything else is one transaction in the database.
  const teamsResult = await resolveTeamTargets(
    db,
    actorUserId,
    input.leagueId,
    build.sourceTeams,
    teamMap,
  );
  if (!teamsResult.ok) return teamsResult;
  const teamFor = (key: string): ResolvedTeam =>
    teamsResult.data.byKey.get(key) ?? { teamId: null, opponentTeamId: null };
  const resolvedSameTeam = gamePutOnOneTeam(build.gameLines, (key) => {
    const team = teamFor(key);
    return team.teamId ?? team.opponentTeamId;
  });
  if (resolvedSameTeam) return resolvedSameTeam;

  // The shape fn_commit_historical_player_stats reads.
  const playerRows = build.playerLines.map((line) => {
    const decision = decisions.get(line.externalPlayerId);
    return {
      externalPlayerId: line.externalPlayerId,
      playerId: decision?.action === 'match' ? decision.playerId : null,
      // A new player record, made by the commit (20261208000001).
      ...(decision?.action === 'create' ? { newPlayer: true, firstName: line.firstName, lastName: line.lastName } : {}),
      playerName: line.playerName,
      jerseyNumber: line.jerseyNumber,
      sourceTeam: line.sourceTeam,
      ...teamFor(line.sourceTeamKey),
      seasonYear: line.seasonYear,
      seasonLabel: line.seasonLabel,
      externalGameId: line.externalGameId,
      gameDate: line.gameDate,
      opponentLabel: line.opponentLabel,
      isSeasonSummary: line.isSeasonSummary,
      gamesPlayed: line.gamesPlayed,
      batting: line.batting ?? null,
      pitching: line.pitching ?? null,
      fielding: line.fielding ?? null,
    };
  });
  // The shape fn_commit_historical_team_stats reads.
  const teamRows = build.teamLines.map((line) => ({
    teamName: line.teamName,
    ...teamFor(sourceTeamKey(line.teamName)),
    seasonYear: line.seasonYear,
    seasonLabel: line.seasonLabel,
    externalGameId: line.externalGameId,
    gameDate: line.gameDate,
    opponentLabel: line.opponentLabel,
    isSeasonSummary: line.isSeasonSummary,
    gamesPlayed: line.gamesPlayed,
    wins: line.wins ?? null,
    losses: line.losses ?? null,
    ties: line.ties ?? null,
    runsFor: line.runsFor ?? null,
    runsAgainst: line.runsAgainst ?? null,
    teamStats: line.teamStats ?? {},
  }));

  // The shape fn_commit_historical_games reads.
  const gameRows = build.gameLines.map((game) => {
    const home = teamFor(game.home.sourceTeamKey);
    const away = teamFor(game.away.sourceTeamKey);
    return {
      externalGameId: game.externalGameId,
      seasonYear: game.seasonYear,
      seasonLabel: game.seasonLabel,
      gameDate: game.gameDate,
      gameTime: game.gameTime,
      location: game.location,
      round: game.round,
      isPlayoff: game.isPlayoff,
      isForfeit: game.isForfeit,
      outcome: game.outcome,
      homeTeamId: home.teamId,
      homeOpponentTeamId: home.opponentTeamId,
      homeSourceLabel: game.home.sourceTeam,
      homeRuns: game.home.runs,
      homeHits: game.home.hits,
      homeErrors: game.home.errors,
      awayTeamId: away.teamId,
      awayOpponentTeamId: away.opponentTeamId,
      awaySourceLabel: game.away.sourceTeam,
      awayRuns: game.away.runs,
      awayHits: game.away.hits,
      awayErrors: game.away.errors,
    };
  });

  // Players, not lines: one matched player can have several game lines.
  const matchedPlayers = new Set(playerRows.flatMap((row) => (row.playerId ? [row.playerId] : []))).size;
  const categories = [
    ...(playerRows.length > 0 ? ['player_stats'] : []),
    ...(teamRows.length > 0 ? ['team_stats'] : []),
    ...(gameRows.length > 0 ? ['game_scores'] : []),
  ];

  const { data, error } = await db.rpc('fn_commit_historical_import', {
    p_batch_id: batch.id,
    p_actor: actorUserId,
    p_player_rows: playerRows,
    p_team_rows: teamRows,
    p_game_rows: gameRows,
    p_details: {
      categories,
      mapping: { files: input.mappings, teams: input.teamMap, season: input.seasonContext },
      counts: { players_matched: matchedPlayers, historical_teams_created: teamsResult.data.created },
    },
  });
  if (error) {
    const result = pgErrorResult<CommitResult>(error.message);
    // The batch is already failed with its expiry note; keep the note.
    if (error.message.startsWith('BATCH_UPLOAD_EXPIRED')) return result;
    const unexplained = result.ok === false && result.code === 'failed';
    if (unexplained) {
      reportError('service.failed', error, {
        userId: actorUserId,
        details: { area: 'historical-import.commit', batchId: batch.id, leagueId: input.leagueId },
      });
    }
    // Note why on a batch that is still open, never on one a commit completed.
    // The commit function holds the batch row (FOR UPDATE) until it ends, so
    // this write waits for a commit still running and then sees its outcome:
    // a batch it marks failed was not committed.
    const { data: noted, error: noteError } = await db
      .from('import_batches')
      .update({ status: 'failed', error_log: [{ message: error.message }] })
      .eq('id', batch.id)
      .in('status', ['previewed', 'failed'])
      .select('id');
    if (noteError) console.error(`[historical-import] failure note failed batch=${batch.id}:`, noteError);
    // An error the database didn't name may be a lost reply to a commit that
    // went through. Unless the batch was just marked failed, the outcome is
    // unknown: point to the history, keep the files, and report no success.
    const confirmedNotCommitted = !noteError && Array.isArray(noted) && noted.length > 0;
    if (unexplained && !confirmedNotCommitted) {
      return serviceError('conflict', COMMIT_OUTCOME_UNKNOWN_MESSAGE);
    }
    return result;
  }

  const written = data as { playerLines: number; teamLines: number; playersCreated?: number; games?: number };
  // The raw files aren't needed once the rows are written (data minimization);
  // the batch row keeps the provenance.
  const stored = parseStoredFiles(batch.storage_path);
  if (stored.length > 0) {
    const { error: removeError } = await db.storage.from(IMPORTS_BUCKET).remove(stored.map((f) => f.path));
    if (removeError) console.error(`[historical-import] file cleanup failed batch=${batch.id}:`, removeError);
  }

  await rebuildImportedSeason(
    db,
    input.leagueId,
    importedSeasonName(input.seasonContext.seasonLabel, input.seasonContext.seasonYear),
    batch.id,
  );

  return serviceOk({
    playerLines: written.playerLines,
    matchedPlayers,
    teamLines: written.teamLines,
    historicalTeamsCreated: teamsResult.data.created,
    // Absent from a database without 20261208000001.
    playersCreated: written.playersCreated ?? 0,
    // Absent from a database without 20261210000001.
    games: written.games ?? 0,
  });
}

/** Undo a committed import: removes its stat rows; teams it created stay. */
export async function rollbackHistoricalImport(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<null>> {
  const parsed = rollbackImportInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { batchId, leagueId } = parsed.data;

  const access = await authorizeImportActor(db, actorUserId, leagueId);
  if (!access.ok) return access;
  const batchResult = await loadBatch(db, batchId, leagueId);
  if (!batchResult.ok) return batchResult;
  if (batchResult.data.status !== 'completed') {
    return serviceError('conflict', 'Only a completed import can be undone.');
  }

  // The season to rebuild after the undo: the one the commit saved, else read
  // off the batch's rows now, before the undo deletes them.
  const savedSeason = seasonContextSchema.safeParse((batchResult.data.mapping as { season?: unknown } | null)?.season);
  let season: string | null = savedSeason.success
    ? importedSeasonName(savedSeason.data.seasonLabel, savedSeason.data.seasonYear)
    : null;
  if (!season) {
    try {
      season = await seasonFromRows(db, batchId, leagueId);
    } catch (err) {
      // The undo goes ahead; the scheduled rebuild clears the season's rows.
      console.error(`[historical-import] season read before undo failed batch=${batchId}:`, err);
    }
  }

  const { error } = await db.rpc('fn_rollback_import_batch', { p_batch_id: batchId, p_actor: actorUserId });
  if (error) {
    reportError('service.failed', error, {
      userId: actorUserId,
      details: { area: 'historical-import.rollback', batchId, leagueId },
    });
    return pgErrorResult(error.message);
  }

  if (season) await rebuildImportedSeason(db, leagueId, season, batchId);
  return serviceOk(null);
}

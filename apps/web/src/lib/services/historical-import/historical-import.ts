import type { SupabaseClient } from '@supabase/supabase-js';
import {
  analyzeImportInputSchema,
  autoDetectMapping,
  bestMatch,
  buildHistoricalImport,
  scoreMatch,
  commitImportInputSchema,
  findSimilarTeam,
  guessSeasonFromFileNames,
  historicalImportAdapterFor,
  previewImportInputSchema,
  rollbackImportInputSchema,
  sourceTeamKey,
  subjectTeamSchema,
  summarizeImportTotals,
  totalsBalanceWarnings,
  type ColumnMapping,
  type HistoricalCategory,
  type HistoricalImportAdapter,
  type HistoricalImportBuild,
  type HistoricalImportFile,
  type HistoricalSeasonContext,
  type HistoricalStatKind,
  type ImportIssue,
  type ImportTotals,
  type MatchCandidate,
  type SkippedImportFile,
  type SourceTeamSummary,
  type SubjectTeam,
} from '@baseball/shared';
import { reportError } from '@/lib/errors/report-error';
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
export type TeamSuggestionReason = 'earlier_import' | 'same_name' | 'similar_name' | 'none';

export interface SourceTeamPreview extends SourceTeamSummary {
  /**
   * Where an earlier import of this league sent the same name, else the team
   * with the same name, else one clearly similar team, else a new historical team.
   */
  suggestion: SubjectTeam;
  suggestionReason: TeamSuggestionReason;
}

export interface PlayerPreview {
  externalPlayerId: string;
  playerName: string;
  jerseyNumber: number | null;
  sourceTeam: string | null;
  hasBatting: boolean;
  hasPitching: boolean;
  suggestion: {
    playerId: string;
    playerName: string;
    reasons: string[];
    /** `auto` is matched by default; `suggest` needs the admin's say-so. */
    classification: 'auto' | 'suggest';
    /**
     * Other league players who match exactly as well (same name and number),
     * each labeled so the admin can tell them apart. Empty for a unique match.
     */
    alternatives: { playerId: string; playerName: string }[];
  } | null;
}

export interface PreviewResult {
  /** Player and team stat lines earlier imports already put in this league for the same season. */
  alreadyImportedLines: number;
  sourceTeams: SourceTeamPreview[];
  players: PlayerPreview[];
  issues: ImportIssue[];
  totals: ImportTotals;
  balanceWarnings: string[];
  teamLineCount: number;
}

export interface CommitResult {
  playerLines: number;
  matchedPlayers: number;
  teamLines: number;
  historicalTeamsCreated: number;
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
}

const GENERIC_FAILURE = 'Something went wrong. Please try again.';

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
    .select('id, league_id, source_platform, storage_path, status')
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
    return serviceError('conflict', "This import's files are gone. Upload them again.");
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
): Promise<ServiceResult<HistoricalImportBuild>> {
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

  const included = parsed.files.filter((f) => includedFiles.includes(f.fileName));
  return serviceOk(buildHistoricalImport(adapterResult.data, included, mappings, season));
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
): Promise<ServiceResult<{ teams: ImportTeamOption[]; historicalTeams: ImportTeamOption[] }>> {
  const [membersResult, opponentsResult] = await Promise.all([
    db
      .from('league_members')
      .select('team_id, opponent_team_id, teams(id, name), opponent_teams(id, name)')
      .eq('league_id', leagueId),
    db.from('opponent_teams').select('id, name, is_historical, linked_team_id').eq('league_id', leagueId).order('name'),
  ]);
  const failure = membersResult.error ?? opponentsResult.error;
  if (failure) {
    console.error(`[historical-import] league teams read failed league=${leagueId}:`, failure);
    return serviceError('failed', GENERIC_FAILURE);
  }
  type TeamRef = { id: string; name: string };
  type MemberRow = { teams: TeamRef | TeamRef[] | null; opponent_teams: TeamRef | TeamRef[] | null };
  const one = (ref: TeamRef | TeamRef[] | null) => (Array.isArray(ref) ? ref[0] : ref) ?? null;
  const teams: ImportTeamOption[] = [];
  for (const row of (membersResult.data ?? []) as MemberRow[]) {
    const team = one(row.teams);
    if (team) teams.push({ id: team.id, name: team.name, kind: 'team' });
    const opponent = one(row.opponent_teams);
    if (opponent) teams.push({ id: opponent.id, name: opponent.name, kind: 'opponent' });
  }
  teams.sort((a, b) => a.name.localeCompare(b.name));
  const memberIds = new Set(teams.map((t) => t.id));
  type OpponentRow = TeamRef & { is_historical: boolean; linked_team_id: string | null };
  const historicalTeams = ((opponentsResult.data ?? []) as OpponentRow[])
    .filter((t) => t.is_historical && !t.linked_team_id && !memberIds.has(t.id))
    .map((t): ImportTeamOption => ({ id: t.id, name: t.name, kind: 'opponent' }));
  return serviceOk({ teams, historicalTeams });
}

type ImportTeamLists = { teams: ImportTeamOption[]; historicalTeams: ImportTeamOption[] };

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
): { suggestion: SubjectTeam; reason: TeamSuggestionReason } {
  if (source.key) {
    for (const entry of remembered) {
      if (entry.sourceTeamKey !== source.key) continue;
      const option = offeredOption(entry.target, lists);
      if (option) return { suggestion: optionTarget(option), reason: 'earlier_import' };
    }
    const sameName = [...lists.teams, ...lists.historicalTeams].find((t) => sourceTeamKey(t.name) === source.key);
    if (sameName) return { suggestion: optionTarget(sameName), reason: 'same_name' };
    const similar = findSimilarTeam(source.name, lists.teams, lists.historicalTeams);
    if (similar) return { suggestion: optionTarget(similar), reason: 'similar_name' };
  }
  return {
    suggestion: { kind: 'new_historical', name: source.name || 'Unknown team', abbreviation: null },
    reason: 'none',
  };
}

const CANDIDATE_PAGE_SIZE = 500;

/** Every player registered in the league, read in pages. */
async function loadMatchCandidates(
  db: SupabaseClient,
  leagueId: string,
): Promise<ServiceResult<MatchCandidate[]>> {
  type PlayerRef = {
    id: string;
    first_name: string | null;
    last_name: string | null;
    jersey_number: number | null;
    date_of_birth: string | null;
  };
  const candidates: MatchCandidate[] = [];
  for (let from = 0; ; from += CANDIDATE_PAGE_SIZE) {
    const { data, error } = await db
      .from('league_players')
      .select('player_id, players(id, first_name, last_name, jersey_number, date_of_birth)')
      .eq('league_id', leagueId)
      .order('player_id')
      .range(from, from + CANDIDATE_PAGE_SIZE - 1);
    if (error) {
      console.error(`[historical-import] league players read failed league=${leagueId} from=${from}:`, error);
      return serviceError('failed', GENERIC_FAILURE);
    }
    const page = (data ?? []) as { players: PlayerRef | PlayerRef[] | null }[];
    for (const row of page) {
      const p = Array.isArray(row.players) ? row.players[0] : row.players;
      if (!p) continue;
      candidates.push({
        playerId: p.id,
        firstName: p.first_name ?? '',
        lastName: p.last_name ?? '',
        jerseyNumber: p.jersey_number,
        dateOfBirth: p.date_of_birth,
      });
    }
    if (page.length < CANDIDATE_PAGE_SIZE) break;
  }
  return serviceOk(candidates);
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

function candidateName(candidate: MatchCandidate): string {
  return `${candidate.firstName} ${candidate.lastName}`.trim();
}

/** A tied candidate's name, number and birth date, which tell namesakes apart. */
function tiedCandidateLabel(candidate: MatchCandidate): string {
  const number = candidate.jerseyNumber === null ? '' : ` #${candidate.jerseyNumber}`;
  const born = candidate.dateOfBirth ? `born ${candidate.dateOfBirth}` : 'no birth date';
  return `${candidateName(candidate)}${number}, ${born}`;
}

async function previewPlayers(
  db: SupabaseClient,
  batch: BatchRow,
  build: HistoricalImportBuild,
): Promise<ServiceResult<PlayerPreview[]>> {
  const candidatesResult = await loadMatchCandidates(db, batch.league_id);
  if (!candidatesResult.ok) return candidatesResult;
  const candidates = candidatesResult.data;
  const byId = new Map(candidates.map((c) => [c.playerId, c]));

  const seen = new Map<string, PlayerPreview>();
  for (const line of build.playerLines) {
    const existing = seen.get(line.externalPlayerId);
    if (existing) {
      existing.hasBatting ||= Boolean(line.batting);
      existing.hasPitching ||= Boolean(line.pitching);
      continue;
    }
    seen.set(line.externalPlayerId, {
      externalPlayerId: line.externalPlayerId,
      playerName: line.playerName,
      jerseyNumber: line.jerseyNumber,
      sourceTeam: line.sourceTeam,
      hasBatting: Boolean(line.batting),
      hasPitching: Boolean(line.pitching),
      suggestion: null,
    });
  }

  const linksResult = await loadEarlierMatches(
    db,
    `${batch.source_platform}:${batch.league_id}`,
    Array.from(seen.keys()),
  );
  if (!linksResult.ok) return linksResult;

  const firstLine = new Map(build.playerLines.map((l) => [l.externalPlayerId, l]));
  for (const preview of seen.values()) {
    const linked = byId.get(linksResult.data.get(preview.externalPlayerId) ?? '');
    if (linked) {
      preview.suggestion = {
        playerId: linked.playerId,
        playerName: candidateName(linked),
        reasons: ['matched in an earlier import'],
        classification: 'auto',
        alternatives: [],
      };
      continue;
    }
    const line = firstLine.get(preview.externalPlayerId);
    if (!line) continue;
    const source = { firstName: line.firstName, lastName: line.lastName, jerseyNumber: line.jerseyNumber };
    const match = bestMatch(source, candidates);
    if (!match || match.classification === 'none') continue;
    const tied = candidates.filter((c) => scoreMatch(source, c).score === match.score);
    if (tied.length < 2) {
      preview.suggestion = {
        playerId: match.candidate.playerId,
        playerName: candidateName(match.candidate),
        reasons: match.reasons,
        classification: match.classification,
        alternatives: [],
      };
      continue;
    }
    // League players who match equally well (same name and number) are all
    // offered, never matched by default, labeled by birth date so the admin
    // can tell them apart. When even that can't, none is offered.
    const labels = tied.map(tiedCandidateLabel);
    if (new Set(labels).size < labels.length) continue;
    const others = tied.filter((c) => c.playerId !== match.candidate.playerId);
    preview.suggestion = {
      playerId: match.candidate.playerId,
      playerName: tiedCandidateLabel(match.candidate),
      reasons: [...match.reasons, 'another league player matches as well'],
      classification: 'suggest',
      alternatives: others.map((c) => ({ playerId: c.playerId, playerName: tiedCandidateLabel(c) })),
    };
  }
  return serviceOk(Array.from(seen.values()));
}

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
  const build = buildResult.data;

  // Lines earlier imports wrote for this league and season, player or team.
  const countEarlier = (table: 'historical_player_game_stats' | 'historical_team_game_stats') =>
    db
      .from(table)
      .select('id', { count: 'exact', head: true })
      .eq('league_id', input.leagueId)
      .eq('season_year', input.seasonContext.seasonYear)
      .eq('season_label', input.seasonContext.seasonLabel)
      .neq('batch_id', batch.id);
  const [teamsResult, playersResult, earlierPlayers, earlierTeams, remembered] = await Promise.all([
    loadLeagueTeams(db, input.leagueId),
    previewPlayers(db, batch, build),
    countEarlier('historical_player_game_stats'),
    countEarlier('historical_team_game_stats'),
    loadRememberedTeams(db, input.leagueId, batch.id),
  ]);
  if (!teamsResult.ok) return teamsResult;
  if (!playersResult.ok) return playersResult;
  const earlierError = earlierPlayers.error ?? earlierTeams.error;
  if (earlierError) {
    console.error(`[historical-import] earlier season read failed batch=${batch.id}:`, earlierError);
    return serviceError('failed', GENERIC_FAILURE);
  }

  const totals = summarizeImportTotals(build.playerLines, build.coverage);
  return serviceOk({
    alreadyImportedLines: (earlierPlayers.count ?? 0) + (earlierTeams.count ?? 0),
    sourceTeams: build.sourceTeams.map((team) => {
      const { suggestion, reason } = suggestTeam(team, teamsResult.data, remembered);
      return { ...team, suggestion, suggestionReason: reason };
    }),
    players: playersResult.data,
    issues: build.issues,
    totals,
    balanceWarnings: totalsBalanceWarnings(totals),
    teamLineCount: build.teamLines.length,
  });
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
  const build = buildResult.data;
  if (build.playerLines.length === 0 && build.teamLines.length === 0) {
    return serviceError('invalid', 'The chosen files have no rows to import.');
  }

  const decisions = new Map(input.reconciliation.map((d) => [d.externalPlayerId, d]));
  const matchedIds = Array.from(
    new Set(input.reconciliation.flatMap((d) => (d.action === 'match' ? [d.playerId] : []))),
  );
  if (matchedIds.length > 0) {
    const candidatesResult = await loadMatchCandidates(db, input.leagueId);
    if (!candidatesResult.ok) return candidatesResult;
    const inLeague = new Set(candidatesResult.data.map((c) => c.playerId));
    if (matchedIds.some((id) => !inLeague.has(id))) {
      return serviceError('invalid', "A matched player isn't in this league.");
    }
  }

  // Historical teams are created first (reused by name, so a retry makes no
  // duplicates); everything else is one transaction in the database.
  const teamsResult = await resolveTeamTargets(
    db,
    actorUserId,
    input.leagueId,
    build.sourceTeams,
    new Map(input.teamMap.map((entry) => [entry.sourceTeamKey, entry.target])),
  );
  if (!teamsResult.ok) return teamsResult;
  const teamFor = (key: string): ResolvedTeam =>
    teamsResult.data.byKey.get(key) ?? { teamId: null, opponentTeamId: null };

  // The shape fn_commit_historical_player_stats reads.
  const playerRows = build.playerLines.map((line) => {
    const decision = decisions.get(line.externalPlayerId);
    return {
      externalPlayerId: line.externalPlayerId,
      playerId: decision?.action === 'match' ? decision.playerId : null,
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

  // Players, not lines: one matched player can have several game lines.
  const matchedPlayers = new Set(playerRows.flatMap((row) => (row.playerId ? [row.playerId] : []))).size;
  const categories = [
    ...(playerRows.length > 0 ? ['player_stats'] : []),
    ...(teamRows.length > 0 ? ['team_stats'] : []),
  ];

  const { data, error } = await db.rpc('fn_commit_historical_import', {
    p_batch_id: batch.id,
    p_actor: actorUserId,
    p_player_rows: playerRows,
    p_team_rows: teamRows,
    p_details: {
      categories,
      mapping: { files: input.mappings, teams: input.teamMap, season: input.seasonContext },
      counts: { players_matched: matchedPlayers, historical_teams_created: teamsResult.data.created },
    },
  });
  if (error) {
    const result = pgErrorResult<CommitResult>(error.message);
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

  const written = data as { playerLines: number; teamLines: number };
  // The raw files aren't needed once the rows are written (data minimization);
  // the batch row keeps the provenance.
  const stored = parseStoredFiles(batch.storage_path);
  if (stored.length > 0) {
    const { error: removeError } = await db.storage.from(IMPORTS_BUCKET).remove(stored.map((f) => f.path));
    if (removeError) console.error(`[historical-import] file cleanup failed batch=${batch.id}:`, removeError);
  }

  return serviceOk({
    playerLines: written.playerLines,
    matchedPlayers,
    teamLines: written.teamLines,
    historicalTeamsCreated: teamsResult.data.created,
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

  const { error } = await db.rpc('fn_rollback_import_batch', { p_batch_id: batchId, p_actor: actorUserId });
  if (error) {
    reportError('service.failed', error, {
      userId: actorUserId,
      details: { area: 'historical-import.rollback', batchId, leagueId },
    });
    return pgErrorResult(error.message);
  }
  return serviceOk(null);
}

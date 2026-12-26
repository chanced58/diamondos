import type { SupabaseClient } from '@supabase/supabase-js';
import JSZip from 'jszip';
import { z } from 'zod';
import {
  Feature,
  MAXPREPS_FILE_NAME,
  buildMaxPrepsGameFile,
  gameIdInputSchema,
  utcToZonedDateTime,
  type MaxPrepsGameFile,
  type MaxPrepsNumberWorn,
  type MaxPrepsPlayerLine,
} from '@baseball/shared';
import { reportError } from '@/lib/errors/report-error';
import { loadGameStats, type GameStatsBundle } from '@/lib/game-stats/load-game-stats';
import { requireTeamFeature } from '../plan-gate';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '../result';
import { resolveGameViewer } from './authorize';
import { fileSlug } from './export-file-names';

/**
 * Exports finished games to MaxPreps: one `import.txt` per game (the format
 * in `@baseball/shared` integrations/maxpreps), or a season's as a ZIP with a
 * folder per game, since MaxPreps imports one game at a time. The team's
 * coaches and platform admins, on a plan with `maxpreps_export`.
 */

const FAILED = "Couldn't load the stats for MaxPreps. Please try again.";
const LOAD_CONCURRENCY = 5;

const seasonInputSchema = z.object({
  teamId: z.string().uuid('Invalid team.'),
  seasonId: z.string().uuid('Invalid season.').optional(),
});

export interface MaxPrepsGame {
  gameId: string;
  opponentName: string | null;
  scheduledAt: string;
  timeZone: string | null;
  playerCount: number;
  /** Players the file leaves out because they have no jersey number. */
  missingJersey: string[];
  /** Players the file leaves out because someone else wears their number now. */
  reassignedJerseys: MaxPrepsGameFile['reassignedJerseys'];
  /** Why the game can't be exported; null when it can. */
  refusal: string | null;
}

export interface MaxPrepsSeason {
  seasons: Array<{ id: string; name: string }>;
  /** The season shown; null when the team has none, and its games without a season are shown. */
  seasonId: string | null;
  /** Finished games, newest first. */
  games: MaxPrepsGame[];
}

export interface MaxPrepsTextFile {
  filename: string;
  text: string;
}

export interface MaxPrepsZipFile {
  filename: string;
  content: ArrayBuffer;
}

interface GameRow {
  id: string;
  team_id: string;
  status: string;
  opponent_name: string | null;
  scheduled_at: string;
  time_zone: string | null;
}

const GAME_COLUMNS = 'id, team_id, status, opponent_name, scheduled_at, time_zone';

/** Null when the actor may export the team's games, else the refusal; a stranger learns nothing about the team. */
async function refuseExport(
  db: SupabaseClient,
  actorUserId: string,
  teamId: string,
  notFound: string,
): Promise<ServiceResult<never> | null> {
  const viewer = await resolveGameViewer(db, actorUserId, teamId);
  if (!viewer) return serviceError('not_found', notFound);
  if (!viewer.isCoach) return serviceError('forbidden', "Only the team's coaches can export to MaxPreps.");
  return requireTeamFeature(db, teamId, Feature.MAXPREPS_EXPORT);
}

/** Our players' lines from the box score's stats. */
function toPlayerLines(bundle: GameStatsBundle): MaxPrepsPlayerLine[] {
  const rosterById = new Map(bundle.roster.map((player) => [player.id, player]));
  const lines = new Map<string, MaxPrepsPlayerLine>();
  const lineFor = (playerId: string, name: string): MaxPrepsPlayerLine => {
    const existing = lines.get(playerId);
    if (existing) return existing;
    const line = { playerId, name: name.trim(), jerseyNumber: rosterById.get(playerId)?.jerseyNumber ?? null };
    lines.set(playerId, line);
    return line;
  };

  for (const batting of bundle.ourBatting) {
    const line = lineFor(batting.playerId, batting.playerName);
    const steals = bundle.baserunning[batting.playerId];
    line.batting = batting;
    line.steals = { stolen: steals?.sb ?? 0, caught: steals?.cs ?? 0 };
  }
  // Caught stealing without batting or scoring: a pinch runner with no batting line.
  for (const [playerId, { sb, cs }] of Object.entries(bundle.baserunning)) {
    const player = rosterById.get(playerId);
    if (player) lineFor(playerId, `${player.firstName} ${player.lastName}`).steals = { stolen: sb, caught: cs };
  }
  for (const fielding of bundle.ourFielding) {
    // Not a guest or an unassigned position: MaxPreps has only the team's own players.
    if (!rosterById.has(fielding.playerId)) continue;
    lineFor(fielding.playerId, fielding.playerName).fielding = fielding;
  }
  for (const pitching of bundle.ourPitching) {
    const line = lineFor(pitching.playerId, pitching.playerName);
    const imported = bundle.importedPitching[pitching.playerId];
    line.pitching = pitching;
    // Zero pitches means nobody counted them, not that none were thrown.
    line.pitchCount = (imported?.pitches ?? pitching.totalPitches) || undefined;
    line.battersFaced = imported?.battersFaced ?? pitching.battersFaced;
  }
  return [...lines.values()];
}

/** Who wears each number on the team today: MaxPreps would give a former player's stats to him. */
function numbersWornNow(bundle: GameStatsBundle): MaxPrepsNumberWorn[] {
  return bundle.roster.flatMap(({ id, firstName, lastName, jerseyNumber, wearsNumberNow }) =>
    wearsNumberNow && jerseyNumber !== null ? [{ playerId: id, name: `${firstName} ${lastName}`.trim(), jerseyNumber }] : [],
  );
}

/** Why a finished game's file can't be used; null when it can. */
function fileRefusal(file: MaxPrepsGameFile): string | null {
  if (file.playerCount === 0) {
    if (file.reassignedJerseys.length > 0) {
      return 'No player in this game can be matched on MaxPreps: other players wear their numbers now.';
    }
    return file.missingJersey.length > 0
      ? 'No player in this game has a jersey number. Add numbers on the roster first.'
      : 'This game has no player stats to export.';
  }
  const shared = file.sharedJerseys[0];
  if (!shared) return null;
  const names = `${shared.names.slice(0, -1).join(', ')} and ${shared.names[shared.names.length - 1]}`;
  return `${names} have the same number, #${shared.jerseyNumber}. MaxPreps matches players by number, so change one on the roster first.`;
}

interface PreparedGame {
  game: MaxPrepsGame;
  text: string;
}

/** Reads the game's stats and builds its file. Throws when the stats can't be read. */
async function prepareGame(db: SupabaseClient, row: GameRow): Promise<PreparedGame> {
  const summary = {
    gameId: row.id,
    opponentName: row.opponent_name,
    scheduledAt: row.scheduled_at,
    timeZone: row.time_zone,
  };
  if (row.status !== 'completed') {
    const refusal = 'Finish the game before exporting it to MaxPreps.';
    return { game: { ...summary, playerCount: 0, missingJersey: [], reassignedJerseys: [], refusal }, text: '' };
  }
  const bundle = await loadGameStats(db, row.id);
  if (!bundle) throw new Error(`Game ${row.id} disappeared while it was being exported`);
  const file = buildMaxPrepsGameFile(toPlayerLines(bundle), {
    supplierId: process.env.MAXPREPS_STAT_SUPPLIER_ID,
    numbersWornNow: numbersWornNow(bundle),
  });
  const { playerCount, missingJersey, reassignedJerseys, text } = file;
  return { game: { ...summary, playerCount, missingJersey, reassignedJerseys, refusal: fileRefusal(file) }, text };
}

async function authorizeAndPrepareGame(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<PreparedGame & { teamId: string }>> {
  const parsed = gameIdInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { gameId } = parsed.data;

  try {
    const { data, error } = await db.from('games').select(GAME_COLUMNS).eq('id', gameId).maybeSingle();
    if (error) throw error;
    if (!data) return serviceError('not_found', 'Game not found.');
    const row = data as GameRow;
    const refused = await refuseExport(db, actorUserId, row.team_id, 'Game not found.');
    if (refused) return refused;
    return serviceOk({ ...(await prepareGame(db, row)), teamId: row.team_id });
  } catch (error) {
    reportError('games.maxpreps-export', error, { userId: actorUserId, gameId });
    return serviceError('failed', FAILED);
  }
}

/** One game as the export page shows it before the download. */
export async function loadMaxPrepsGame(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<MaxPrepsGame & { teamId: string }>> {
  const prepared = await authorizeAndPrepareGame(db, actorUserId, rawInput);
  return prepared.ok ? serviceOk({ ...prepared.data.game, teamId: prepared.data.teamId }) : prepared;
}

/** One finished game's import file. */
export async function buildMaxPrepsGameExport(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<MaxPrepsTextFile>> {
  const prepared = await authorizeAndPrepareGame(db, actorUserId, rawInput);
  if (!prepared.ok) return prepared;
  const { game, text } = prepared.data;
  return game.refusal ? serviceError('conflict', game.refusal) : serviceOk({ filename: MAXPREPS_FILE_NAME, text });
}

interface PreparedSeason extends Omit<MaxPrepsSeason, 'games'> {
  prepared: PreparedGame[];
}

async function authorizeAndPrepareSeason(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<PreparedSeason>> {
  const parsed = seasonInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { teamId, seasonId: requested } = parsed.data;

  try {
    const refused = await refuseExport(db, actorUserId, teamId, 'Team not found.');
    if (refused) return refused;

    const { data: seasonRows, error: seasonError } = await db
      .from('seasons')
      .select('id, name, is_active')
      .eq('team_id', teamId)
      .order('start_date', { ascending: false });
    if (seasonError) throw seasonError;
    const seasons = (seasonRows ?? []) as Array<{ id: string; name: string; is_active: boolean }>;
    const season = requested
      ? seasons.find((s) => s.id === requested)
      : (seasons.find((s) => s.is_active) ?? seasons[0]);
    if (requested && !season) return serviceError('not_found', 'Season not found.');

    const query = db.from('games').select(GAME_COLUMNS).eq('team_id', teamId).eq('status', 'completed');
    const { data: gameRows, error: gamesError } = await (season
      ? query.eq('season_id', season.id)
      : query.is('season_id', null)
    ).order('scheduled_at', { ascending: false });
    if (gamesError) throw gamesError;

    const rows = (gameRows ?? []) as GameRow[];
    const prepared: PreparedGame[] = [];
    for (let i = 0; i < rows.length; i += LOAD_CONCURRENCY) {
      prepared.push(...(await Promise.all(rows.slice(i, i + LOAD_CONCURRENCY).map((row) => prepareGame(db, row)))));
    }
    return serviceOk({ seasons: seasons.map(({ id, name }) => ({ id, name })), seasonId: season?.id ?? null, prepared });
  } catch (error) {
    reportError('games.maxpreps-export', error, { userId: actorUserId, teamId });
    return serviceError('failed', FAILED);
  }
}

/** A season's finished games, each with what its file would hold or why it has none. */
export async function loadMaxPrepsSeason(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<MaxPrepsSeason>> {
  const result = await authorizeAndPrepareSeason(db, actorUserId, rawInput);
  if (!result.ok) return result;
  const { prepared, ...season } = result.data;
  return serviceOk({ ...season, games: prepared.map(({ game }) => game) });
}

/** The game's folder: every file must keep the name `import.txt`, so the folder says which game it is. */
function folderName({ scheduledAt, timeZone, opponentName }: MaxPrepsGame): string {
  return `${utcToZonedDateTime(scheduledAt, timeZone).date}-vs-${opponentName ? fileSlug(opponentName) : 'opponent'}`;
}

/** Every exportable game of a season as a ZIP, a folder per game; games that can't be exported are left out. */
export async function buildMaxPrepsSeasonExport(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<MaxPrepsZipFile>> {
  const result = await authorizeAndPrepareSeason(db, actorUserId, rawInput);
  if (!result.ok) return result;
  const { seasons, seasonId } = result.data;
  const exportable = result.data.prepared.filter(({ game }) => game.refusal === null);
  if (exportable.length === 0) return serviceError('conflict', 'No finished game in this season can be exported yet.');

  const zip = new JSZip();
  const used = new Set<string>();
  // Oldest first, so the second game of a doubleheader is the one numbered 2.
  for (const { game, text } of [...exportable].reverse()) {
    const folder = folderName(game);
    let name = folder;
    for (let number = 2; used.has(name); number += 1) name = `${folder}-game-${number}`;
    used.add(name);
    zip.file(`${name}/${MAXPREPS_FILE_NAME}`, text);
  }

  const seasonName = seasons.find((s) => s.id === seasonId)?.name;
  return serviceOk({
    filename: `maxpreps${seasonName ? `-${fileSlug(seasonName)}` : ''}.zip`,
    content: await zip.generateAsync({ type: 'arraybuffer' }),
  });
}

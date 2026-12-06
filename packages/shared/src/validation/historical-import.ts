import { z } from 'zod';
import {
  MAX_IMPORT_PLAYER_ID_LENGTH,
  MAX_IMPORT_TEAM_KEY_LENGTH,
} from '../integrations/historical/player-stat-import';

/**
 * Validation for the league historical-data import flow. Raw rows arrive as
 * loose strings (validated leniently at the parse boundary); the action inputs
 * below are the strict contracts the server enforces before touching the
 * database.
 */

export const historicalImportPlatformSchema = z.enum(['home_team']);
export const historicalCategorySchema = z.enum(['rosters', 'player_stats', 'team_stats', 'game_scores']);

/** Phase A: which league + platform is being imported (the files ride in FormData). */
export const analyzeImportInputSchema = z.object({
  leagueId: z.string().uuid(),
  sourcePlatform: historicalImportPlatformSchema,
});
export type AnalyzeImportInput = z.infer<typeof analyzeImportInputSchema>;

/**
 * What to do with one source player. `match` links their stats to an existing
 * league player; `history_only` keeps the stats under the source name with no
 * player record (the default for players who aren't in the league today).
 */
export const reconcileDecisionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('match'),
    externalPlayerId: z.string().min(1).max(MAX_IMPORT_PLAYER_ID_LENGTH),
    playerId: z.string().uuid(),
  }),
  /** Kept for older clients: stats under the source name, no player. */
  z.object({
    action: z.literal('history_only'),
    externalPlayerId: z.string().min(1).max(MAX_IMPORT_PLAYER_ID_LENGTH),
  }),
  /** A new player record, created by the commit (see fn_commit_historical_player_stats). */
  z.object({
    action: z.literal('create'),
    externalPlayerId: z.string().min(1).max(MAX_IMPORT_PLAYER_ID_LENGTH),
  }),
]);
export type ReconcileDecision = z.infer<typeof reconcileDecisionSchema>;

/** Per-file source-column → internal-field mapping, keyed by file name. */
export const fileMappingsSchema = z.record(z.string().max(255), z.record(z.string().max(100), z.string().max(60)));

/** The season an import is for: the admin enters both before uploading. */
export const seasonContextSchema = z.object({
  seasonYear: z.number().int().min(1900, 'Enter the season year.').max(2100, 'Enter the season year.'),
  seasonLabel: z.string().trim().min(1, 'Name the season, for example Summer 2009.').max(60),
});
export type SeasonContext = z.infer<typeof seasonContextSchema>;

/**
 * Where a team named in the files lands: an existing platform team in the
 * league, an existing league-owned opponent team, or a new historical team.
 */
export const subjectTeamSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('team'), teamId: z.string().uuid() }),
  z.object({ kind: z.literal('opponent'), opponentTeamId: z.string().uuid() }),
  z.object({
    kind: z.literal('new_historical'),
    name: z.string().trim().min(1).max(100),
    abbreviation: z.string().trim().max(10).nullable().optional(),
  }),
]);
export type SubjectTeam = z.infer<typeof subjectTeamSchema>;

/**
 * One source team's destination, keyed by `sourceTeamKey` ('' = rows with no
 * team). The engine leaves out rows whose key is longer, so every key a
 * preview shows fits here.
 */
export const teamMapEntrySchema = z.object({
  sourceTeamKey: z.string().max(MAX_IMPORT_TEAM_KEY_LENGTH),
  target: subjectTeamSchema,
  /** The admin confirmed this team's name and destination. */
  confirmed: z.literal(true, { errorMap: () => ({ message: 'Confirm every team before importing.' }) }),
});
export type TeamMapEntry = z.infer<typeof teamMapEntrySchema>;

/** Between A and B: rebuild the preview (teams, players, checks) from edited mappings. */
export const previewImportInputSchema = z.object({
  batchId: z.string().uuid(),
  leagueId: z.string().uuid(),
  includedFiles: z.array(z.string().min(1).max(255)).min(1, 'Choose at least one file to import.').max(50),
  mappings: fileMappingsSchema,
  seasonContext: seasonContextSchema,
});
export type PreviewImportInput = z.infer<typeof previewImportInputSchema>;

/** After the teams are confirmed: each player's options come from their team's destination. */
export const previewImportPlayersInputSchema = previewImportInputSchema.extend({
  teamMap: z.array(teamMapEntrySchema).max(500),
});
export type PreviewImportPlayersInput = z.infer<typeof previewImportPlayersInputSchema>;

/** Phase B: the confirmed files, mappings, teams and players, committed to the DB. */
export const commitImportInputSchema = z.object({
  batchId: z.string().uuid(),
  leagueId: z.string().uuid(),
  includedFiles: z.array(z.string().min(1).max(255)).min(1).max(50),
  mappings: fileMappingsSchema,
  teamMap: z.array(teamMapEntrySchema).max(500),
  reconciliation: z.array(reconcileDecisionSchema).max(20000),
  seasonContext: seasonContextSchema,
  /**
   * The league stat innings the reviewed preview read ERA by. The commit refuses
   * when the league's setting has changed since, so earned runs filled in from
   * ERA are the ones the admin saw. Optional for clients from before it.
   */
  statInnings: z.number().int().min(1).max(20).optional(),
});
export type CommitImportInput = z.infer<typeof commitImportInputSchema>;

export const rollbackImportInputSchema = z.object({
  batchId: z.string().uuid(),
  leagueId: z.string().uuid(),
});
export type RollbackImportInput = z.infer<typeof rollbackImportInputSchema>;

import { z } from 'zod';

/**
 * Combine league players (league admin, from a league player page): a
 * duplicate record's lines count for the kept player in all seasons (now and
 * later) or the named snapshot seasons. See CLAUDE.md LeaguePlayerCombine.
 */

/** Search the league's players to combine into the kept player. */
export const mergeCandidatesInputSchema = z.object({
  leagueId: z.string().uuid(),
  targetPlayerId: z.string().uuid(),
  query: z.string().trim().min(2, 'Type at least two letters.').max(60),
});
export type MergeCandidatesInput = z.infer<typeof mergeCandidatesInputSchema>;

/** The combines feeding a kept player's lines. */
export const playerMergesInputSchema = z.object({
  leagueId: z.string().uuid(),
  targetPlayerId: z.string().uuid(),
});
export type PlayerMergesInput = z.infer<typeof playerMergesInputSchema>;

const seasonNamesSchema = z
  .array(z.string().trim().min(1).max(100))
  .min(1, 'Pick at least one season.')
  .max(200)
  .transform((seasons) => [...new Set(seasons)]);

export const createPlayerMergeInputSchema = z
  .object({
    leagueId: z.string().uuid(),
    sourcePlayerId: z.string().uuid(),
    targetPlayerId: z.string().uuid(),
    seasons: z.union([z.literal('all'), seasonNamesSchema]),
  })
  .refine((input) => input.sourcePlayerId !== input.targetPlayerId, { message: 'Pick a different player.' });
export type CreatePlayerMergeInput = z.infer<typeof createPlayerMergeInputSchema>;

export const undoPlayerMergeInputSchema = z.object({
  leagueId: z.string().uuid(),
  mergeId: z.string().uuid(),
});
export type UndoPlayerMergeInput = z.infer<typeof undoPlayerMergeInputSchema>;

/** Search the league's players to combine a history player into. */
export const historyCombineCandidatesInputSchema = z.object({
  leagueId: z.string().uuid(),
  historyPlayerId: z.string().uuid(),
  query: z.string().trim().min(2, 'Type at least two letters.').max(60),
});
export type HistoryCombineCandidatesInput = z.infer<typeof historyCombineCandidatesInputSchema>;

/** Combine a history player into a kept player for all seasons. */
export const combineHistoryPlayerInputSchema = z
  .object({
    leagueId: z.string().uuid(),
    historyPlayerId: z.string().uuid(),
    keptPlayerId: z.string().uuid(),
    useHistoryName: z.boolean(),
  })
  .refine((input) => input.historyPlayerId !== input.keptPlayerId, { message: 'Pick a different player.' });
export type CombineHistoryPlayerInput = z.infer<typeof combineHistoryPlayerInputSchema>;

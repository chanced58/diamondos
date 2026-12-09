import { z } from 'zod';

/**
 * League awards: the built-in League Champion per season and the league's
 * own player or team awards, managed on League Admin → Awards and shown on the
 * league home and /l/:slug/awards. See LeagueAward in CLAUDE.md.
 */

export const LEAGUE_CHAMPION_AWARD_NAME = 'League Champion';
export const MAX_LEAGUE_AWARDS = 30;
export const COMMON_AWARD_NAMES = [
  'MVP',
  'Cy Young',
  'Rookie of the Year',
  'Gold Glove',
  'Silver Slugger',
  'Reliever of the Year',
  'Batting Title',
  'Comeback Player',
] as const;

export const awardRecipientSchema = z.enum(['player', 'team']);
export type AwardRecipient = z.infer<typeof awardRecipientSchema>;

/** A winning team: an app team (`teams`) or a league-owned or historical `opponent_teams` row. */
export const awardTeamRefSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('team'), teamId: z.string().uuid() }).strict(),
  z.object({ kind: z.literal('opponent'), opponentTeamId: z.string().uuid() }).strict(),
]);
export type AwardTeamRef = z.infer<typeof awardTeamRefSchema>;

const EDIT_VERSION_MESSAGE = 'Reload the page and try again.';
const leagueIdSchema = z.string().uuid();
const idSchema = z.string().uuid();
/** The row's `updated_at` when the form opened it: an edit of a row changed since is refused. */
const expectedUpdatedAtSchema = z.string().min(1, EDIT_VERSION_MESSAGE).max(64);
const seasonSchema = z
  .string()
  .trim()
  .min(1, 'Choose a season.')
  .max(60, 'Season names can be at most 60 characters.');
const noteSchema = z.string().trim().max(200, 'Notes can be at most 200 characters.').default('');

function requireVersionWhenEditing(value: { id?: string; expectedUpdatedAt?: string }): boolean {
  return value.id === undefined || value.expectedUpdatedAt !== undefined;
}
const VERSION_REFINE = { message: EDIT_VERSION_MESSAGE, path: ['expectedUpdatedAt'] };

export const leagueAwardsInputSchema = z.object({ leagueId: leagueIdSchema });

export const saveLeagueAwardInputSchema = z
  .object({
    leagueId: leagueIdSchema,
    id: idSchema.optional(),
    name: z
      .string()
      .trim()
      .min(1, 'Give the award a name.')
      .max(60, 'Award names can be at most 60 characters.')
      .refine(
        (name) => name.toLowerCase() !== LEAGUE_CHAMPION_AWARD_NAME.toLowerCase(),
        `${LEAGUE_CHAMPION_AWARD_NAME} is built in.`,
      ),
    description: z.string().trim().max(200, 'Descriptions can be at most 200 characters.').default(''),
    recipient: awardRecipientSchema,
    expectedUpdatedAt: expectedUpdatedAtSchema.optional(),
  })
  .refine(requireVersionWhenEditing, VERSION_REFINE);
export type SaveLeagueAwardInput = z.infer<typeof saveLeagueAwardInputSchema>;

export const deleteLeagueAwardInputSchema = z.object({ leagueId: leagueIdSchema, id: idSchema });

export const moveLeagueAwardInputSchema = z.object({
  leagueId: leagueIdSchema,
  id: idSchema,
  direction: z.enum(['up', 'down']),
});

export const setLeagueChampionInputSchema = z.object({
  leagueId: leagueIdSchema,
  season: seasonSchema,
  team: awardTeamRefSchema,
  note: noteSchema,
  /** Absent: enter a champion for a season with none. Present: change the one the form opened. */
  expectedUpdatedAt: expectedUpdatedAtSchema.optional(),
});
export type SetLeagueChampionInput = z.infer<typeof setLeagueChampionInputSchema>;

export const clearLeagueChampionInputSchema = z.object({
  leagueId: leagueIdSchema,
  season: seasonSchema,
  expectedUpdatedAt: expectedUpdatedAtSchema,
});

export const saveAwardWinnerInputSchema = z
  .object({
    leagueId: leagueIdSchema,
    awardId: idSchema,
    id: idSchema.optional(),
    season: seasonSchema,
    /** The winning player for a player award; null for a team award. */
    playerId: idSchema.nullable(),
    /** The winning team, or the team the player played for that season. */
    team: awardTeamRefSchema,
    note: noteSchema,
    expectedUpdatedAt: expectedUpdatedAtSchema.optional(),
  })
  .refine(requireVersionWhenEditing, VERSION_REFINE);
export type SaveAwardWinnerInput = z.infer<typeof saveAwardWinnerInputSchema>;

export const removeAwardWinnerInputSchema = z.object({
  leagueId: leagueIdSchema,
  id: idSchema,
  expectedUpdatedAt: expectedUpdatedAtSchema,
});

export const addAwardSeasonInputSchema = z.object({ leagueId: leagueIdSchema, season: seasonSchema });
export const removeAwardSeasonInputSchema = z.object({ leagueId: leagueIdSchema, season: seasonSchema });

import { z } from 'zod';

/**
 * Contract for `GET /api/m/v1/tournaments`: every tournament whose team has
 * them on its plan, newest first, for a platform admin, whose phone can't tell
 * the plans of teams they aren't on. Everyone else reads the list from
 * Supabase and filters it by their own teams' features.
 */
export const tournamentListResponseSchema = z.object({
  tournaments: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      /** `YYYY-MM-DD`, the tournament's own calendar days. */
      startDate: z.string(),
      endDate: z.string(),
      status: z.string(),
      /** The teams entered (one, today); the tournament follows their plan. */
      teamIds: z.array(z.string()),
    }),
  ),
});
export type TournamentListResponse = z.infer<typeof tournamentListResponseSchema>;

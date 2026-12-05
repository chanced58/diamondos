import { z } from 'zod';
import { SEASON_TERMS } from './team-seasons';

/**
 * Start new season (league admin): the league's next season, named with
 * `seasonFor(term, year)` so the league's and its teams' season names match.
 */
export const startLeagueSeasonInputSchema = z.object({
  leagueId: z.string().uuid(),
  term: z.enum(SEASON_TERMS, { errorMap: () => ({ message: 'Pick Spring, Summer, Fall or Winter.' }) }),
  year: z.number().int().min(2000, 'Pick a year from 2000 to 2100.').max(2100, 'Pick a year from 2000 to 2100.'),
});
export type StartLeagueSeasonInput = z.infer<typeof startLeagueSeasonInputSchema>;

/** What starting a season did, by team name. */
export const startLeagueSeasonResultSchema = z.object({
  season: z.string(),
  /** Teams now on the new season. */
  switched: z.array(z.string()),
  /** Teams given the season but left on another league's current season. */
  notSwitched: z.array(z.object({ teamName: z.string(), otherLeagueName: z.string() })),
  /** Teams that could not be given the season; pressing it again retries them. */
  failed: z.array(z.string()),
});
export type StartLeagueSeasonResult = z.infer<typeof startLeagueSeasonResultSchema>;

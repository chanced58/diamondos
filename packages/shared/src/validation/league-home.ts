import { z } from 'zod';

/**
 * Contracts for the league home (the web /l/:slug page) and its team stat
 * page (/l/:slug/team/:teamId) as the phone shows them, from
 * `GET /api/m/v1/leagues/:slug/home` and `…/teams/:teamId`. The app is always
 * signed in, so it gets the signed-in view: full names, and opted-out players
 * as on the web for a signed-in viewer. Values arrive formatted for display
 * (`display`), with the number alongside where a table sorts by it.
 */

const slugSchema = z.string().trim().min(1, 'Missing league.').max(200);
const seasonSchema = z.string().trim().max(100).optional();

export const leagueHomeInputSchema = z.object({
  slug: slugSchema,
  season: seasonSchema,
  /** The viewer's active team, to mark its rows; ignored unless they're on it. */
  teamId: z.string().uuid().optional(),
});
export type LeagueHomeInput = z.input<typeof leagueHomeInputSchema>;

export const leagueTeamInputSchema = z.object({
  slug: slugSchema,
  teamId: z.string().uuid('Missing team.'),
  season: seasonSchema,
});
export type LeagueTeamInput = z.input<typeof leagueTeamInputSchema>;

const standingRowSchema = z.object({
  /** The platform team (null for a league opponent), whose stat page opens from it. */
  teamId: z.string().nullable(),
  name: z.string(),
  wins: z.number(),
  losses: z.number(),
  ties: z.number(),
  winPct: z.number(),
  runsFor: z.number(),
  runsAgainst: z.number(),
  /** Current streak, "W3" / "L1" / "T1"; '' before the first game (and from an older server). */
  streak: z.string().default(''),
});
export type LeagueHomeStandingRow = z.infer<typeof standingRowSchema>;

const leaderRowSchema = z.object({
  id: z.string(),
  rank: z.number(),
  name: z.string(),
  /** The player's team; null on a team board. */
  teamName: z.string().nullable(),
  teamId: z.string().nullable(),
  display: z.string(),
  /** The viewer's own team (or its player). */
  ours: z.boolean(),
});
export type LeagueLeaderRow = z.infer<typeof leaderRowSchema>;

const leaderBoardSchema = z.object({ key: z.string(), label: z.string(), rows: z.array(leaderRowSchema) });
export type LeagueLeaderBoard = z.infer<typeof leaderBoardSchema>;

export const LEADER_TABS = ['batting', 'pitching', 'team', 'special'] as const;
export type LeaderTab = (typeof LEADER_TABS)[number];

export const LEAGUE_HOME_SECTIONS = ['hero', 'standings', 'spotlights', 'leaders', 'recent'] as const;

const leagueGameItemSchema = z.object({
  id: z.string(),
  homeTeamId: z.string(),
  homeName: z.string(),
  awayTeamId: z.string(),
  awayName: z.string(),
  homeRuns: z.number().optional(),
  awayRuns: z.number().optional(),
  scheduledAt: z.string(),
  timeZone: z.string().nullable(),
});

/** One current announcement on the league home. */
export const leagueHomeAnnouncementSchema = z.object({
  id: z.string(),
  title: z.string(),
  body: z.string(),
  imageUrl: z.string().nullable(),
  linkUrl: z.string().nullable(),
});
export type LeagueHomeAnnouncement = z.infer<typeof leagueHomeAnnouncementSchema>;

/** One current sponsor ad on the league home. */
export const leagueHomeSponsorAdSchema = z.object({
  id: z.string(),
  sponsorName: z.string(),
  imageUrl: z.string(),
  linkUrl: z.string().nullable(),
});
export type LeagueHomeSponsorAd = z.infer<typeof leagueHomeSponsorAdSchema>;

/** How a block shows (never `hidden`: a hidden block is left out) and its current items, in the league's order. */
export interface LeagueHomePromotionBlock<T> {
  display: 'constant' | 'slideshow';
  items: T[];
}

const promotionBlockSchema = <T extends z.ZodTypeAny>(item: T) =>
  z.object({ display: z.enum(['constant', 'slideshow']), items: z.array(item) });

export const leagueHomeResponseSchema = z.object({
  slug: z.string(),
  league: z.object({ id: z.string(), name: z.string(), logoUrl: z.string().nullable() }),
  /** The sections the league shows, in its order (the web page's theme). */
  sections: z.array(z.enum(LEAGUE_HOME_SECTIONS)),
  season: z.string(),
  /** Every season, newest first: played, imported and the league's current one. */
  seasons: z.array(z.string()),
  /** The seasons in `seasons` shown from imported history. Absent from older web deploys. */
  importedSeasons: z.array(z.string()).optional(),
  counters: z.object({ teams: z.number(), games: z.number() }),
  /** When the standings and stats were last rebuilt. */
  updatedAt: z.string().nullable(),
  /** The whole league, best first. */
  standings: z.array(standingRowSchema),
  /** Per division, alphabetically; empty when the league has none. */
  divisions: z.array(z.object({ id: z.string(), name: z.string(), rows: z.array(standingRowSchema) })),
  /** League Leaders by tab; custom boards are under Special when the league shows them. */
  leaders: z.object({
    batting: z.array(leaderBoardSchema),
    pitching: z.array(leaderBoardSchema),
    team: z.array(leaderBoardSchema),
    special: z.array(leaderBoardSchema),
  }),
  spotlights: z.array(
    z.object({
      kind: z.enum(['player', 'team']),
      subjectName: z.string(),
      /** A hot team's own page. */
      subjectTeamId: z.string().nullable(),
      teamName: z.string().nullable(),
      teamId: z.string().nullable(),
      blurb: z.string(),
    }),
  ),
  recent: z.array(
    z.object({
      id: z.string(),
      teamName: z.string(),
      teamId: z.string(),
      opponent: z.string().nullable(),
      ourScore: z.number(),
      theirScore: z.number(),
      result: z.enum(['W', 'L', 'T']),
    }),
  ),
  upcoming: z.array(z.object({ id: z.string(), label: z.string() })),
  /**
   * For leagues that schedule their own games: one entry per game with both
   * teams. `recent` / `upcoming` above carry the same games in the older shape.
   */
  leagueGames: z
    .object({ recent: z.array(leagueGameItemSchema), upcoming: z.array(leagueGameItemSchema) })
    .optional(),
  /**
   * The league's announcements and sponsor ads, when it shows any now. Placed
   * by `withPromotionBlocks`, not listed in `sections`, so older apps (whose
   * `sections` enum doesn't know them) keep parsing. Absent from older web deploys.
   */
  announcements: promotionBlockSchema(leagueHomeAnnouncementSchema).optional(),
  sponsorAds: promotionBlockSchema(leagueHomeSponsorAdSchema).optional(),
  /** When an announcement or ad next starts or ends: reload the league home then. Absent when nothing changes. */
  promotionsChangeAt: z.string().optional(),
  /** The Teams list for the shown season, by name; each opens its team page. Absent from older web deploys. */
  teams: z
    .array(
      z.object({
        id: z.string(),
        name: z.string(),
        logoUrl: z.string().nullable(),
        divisionName: z.string().nullable(),
      }),
    )
    .optional(),
});
export type LeagueHomeResponse = z.infer<typeof leagueHomeResponseSchema>;

const playerTableSchema = z.object({
  /** Column order; `sortDir` is the column's best-first direction. */
  columns: z.array(z.object({ key: z.string(), label: z.string(), sortDir: z.enum(['asc', 'desc']) })),
  rows: z.array(
    z.object({
      playerId: z.string(),
      name: z.string(),
      /** Stats hidden for this viewer: every cell is "—" and the row sorts last. */
      optedOut: z.boolean(),
      /** Per column key: the number to sort by (null when hidden) and the text to show. */
      cells: z.record(z.string(), z.object({ value: z.number().nullable(), display: z.string() })),
    }),
  ),
});
export type LeagueTeamPlayerTable = z.infer<typeof playerTableSchema>;

export const leagueTeamResponseSchema = z.object({
  slug: z.string(),
  league: z.object({ id: z.string(), name: z.string() }),
  season: z.string(),
  team: z.object({ id: z.string(), name: z.string(), logoUrl: z.string().nullable() }),
  record: z.object({
    wins: z.number(),
    losses: z.number(),
    ties: z.number(),
    winPct: z.number(),
    runsFor: z.number(),
    runsAgainst: z.number(),
  }),
  /** Place among the league's teams by win percentage; null when unranked. */
  rank: z.object({ rank: z.number().nullable(), total: z.number() }),
  divisionName: z.string().nullable(),
  teamStats: z.array(z.object({ key: z.string(), label: z.string(), display: z.string() })),
  batting: playerTableSchema,
  /** Only players who pitched. */
  pitching: playerTableSchema,
  /** The season's standings row has at least one game. Absent from older web deploys. */
  hasGames: z.boolean().optional(),
  /** false: a league-owned team whose stats are hidden. Absent from older web deploys. */
  statsShown: z.boolean().optional(),
  /** The team's current sponsor ads, when it shows any now. Absent from older web deploys. */
  sponsorAds: promotionBlockSchema(leagueHomeSponsorAdSchema).optional(),
  /** When a sponsor ad next starts or ends: reload the team page then. Absent when nothing changes. */
  promotionsChangeAt: z.string().optional(),
});
export type LeagueTeamResponse = z.infer<typeof leagueTeamResponseSchema>;

import { z } from 'zod';
import { leagueScoringSettingsSchema } from './league-scoring-settings';

/**
 * Contracts for league administration on mobile (the web /league/admin
 * pages), served by `/api/m/v1/league-admin/:leagueId/*`. League staff
 * (admins and managers) read and add or remove divisions; only league admins
 * change players, teams and scoring settings, and see and remove staff. The player write inputs reuse
 * `createLeaguePlayerSchema`, `transferPlayerSchema` and `releasePlayerSchema`
 * from `league-player.ts`; the settings are `leagueScoringSettingsSchema`.
 */

const uuid = z.string().uuid();

export const leagueAdminInputSchema = z.object({ leagueId: uuid });
export const leagueAdminPlayerInputSchema = z.object({ leagueId: uuid, playerId: uuid });

// ── League players ───────────────────────────────────────────────────────────

export const leagueAdminPlayerSchema = z.object({
  playerId: z.string(),
  firstName: z.string(),
  lastName: z.string(),
  jerseyNumber: z.number().nullable(),
  primaryPosition: z.string().nullable(),
  /** Null for a free agent. */
  teamId: z.string().nullable(),
  teamName: z.string().nullable(),
});
export type LeagueAdminPlayer = z.infer<typeof leagueAdminPlayerSchema>;

/** An active platform team in the league, which players can be assigned to. */
export const leagueAdminTeamSchema = z.object({
  teamId: z.string(),
  name: z.string(),
  divisionId: z.string().nullable(),
});
export type LeagueAdminTeam = z.infer<typeof leagueAdminTeamSchema>;

export const leagueAdminDivisionSchema = z.object({ id: z.string(), name: z.string() });
export type LeagueAdminDivision = z.infer<typeof leagueAdminDivisionSchema>;

/** The league's registered players (guest-only identities excluded), its teams and divisions. */
export const leaguePlayersResponseSchema = z.object({
  league: z.object({ id: z.string(), name: z.string() }),
  /** League admins add, trade and release players; managers read. */
  canEdit: z.boolean(),
  players: z.array(leagueAdminPlayerSchema),
  teams: z.array(leagueAdminTeamSchema),
  divisions: z.array(leagueAdminDivisionSchema),
});
export type LeaguePlayersResponse = z.infer<typeof leaguePlayersResponseSchema>;

export const PLAYER_TRANSFER_TYPES = ['initial_assignment', 'trade', 'release', 'reassignment'] as const;
export type PlayerTransferType = (typeof PLAYER_TRANSFER_TYPES)[number];

export const PLAYER_TRANSFER_TYPE_LABELS: Record<PlayerTransferType, string> = {
  initial_assignment: 'Initial assignment',
  trade: 'Trade',
  release: 'Release',
  reassignment: 'Season move',
};

export const leaguePlayerTransferSchema = z.object({
  id: z.string(),
  type: z.enum(PLAYER_TRANSFER_TYPES).nullable(),
  fromTeamName: z.string().nullable(),
  /** Null when the move made them a free agent. */
  toTeamName: z.string().nullable(),
  transferredAt: z.string(),
  reason: z.string().nullable(),
});
export type LeaguePlayerTransfer = z.infer<typeof leaguePlayerTransferSchema>;

/** One league player, their transfer history (newest first) and the league's teams. */
export const leaguePlayerDetailResponseSchema = z.object({
  canEdit: z.boolean(),
  player: leagueAdminPlayerSchema.extend({
    dateOfBirth: z.string().nullable(),
    bats: z.string().nullable(),
    throws: z.string().nullable(),
    graduationYear: z.number().nullable(),
  }),
  transfers: z.array(leaguePlayerTransferSchema),
  teams: z.array(leagueAdminTeamSchema),
});
export type LeaguePlayerDetailResponse = z.infer<typeof leaguePlayerDetailResponseSchema>;

export const leaguePlayerCreatedResponseSchema = z.object({ playerId: z.string() });
export type LeaguePlayerCreatedResponse = z.infer<typeof leaguePlayerCreatedResponseSchema>;

/**
 * A player from the league's imported history who isn't in the league now
 * (no `league_players` row, no active roster spot): League Players' League
 * history tab and Add Player → From league history. Last team and season are
 * from their newest imported line; `seasons` newest first.
 */
export const historicalLeaguePlayerSchema = z.object({
  playerId: z.string(),
  firstName: z.string(),
  lastName: z.string(),
  jerseyNumber: z.number().nullable(),
  lastTeamName: z.string().nullable(),
  lastSeason: z.string(),
  seasons: z.array(z.string()),
});
export type HistoricalLeaguePlayer = z.infer<typeof historicalLeaguePlayerSchema>;

/**
 * A move either happened, or stopped because the player's jersey number is
 * taken on the destination team: the admin can then confirm, clearing it.
 */
export const transferLeaguePlayerResponseSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('moved'), transferId: z.string() }),
  z.object({ status: z.literal('jersey_conflict'), jerseyNumber: z.number().nullable(), conflictingPlayerName: z.string() }),
]);
export type TransferLeaguePlayerResponse = z.infer<typeof transferLeaguePlayerResponseSchema>;

export const releaseLeaguePlayerResponseSchema = z.object({ transferId: z.string() });
export type ReleaseLeaguePlayerResponse = z.infer<typeof releaseLeaguePlayerResponseSchema>;

/** `''` all teams, `'free'` free agents, or a team id. */
export interface LeaguePlayerFilter {
  search: string;
  teamId: string;
  divisionId: string;
}

/**
 * The web League Players filters: a name or jersey search, a team (or free
 * agents) and a division. Free agents have no division, so the division
 * filter is ignored while looking at them.
 */
export function filterLeaguePlayers(
  players: LeagueAdminPlayer[],
  teams: LeagueAdminTeam[],
  filter: LeaguePlayerFilter,
): LeagueAdminPlayer[] {
  const search = filter.search.trim().toLowerCase();
  const divisionByTeam = new Map(teams.map((team) => [team.teamId, team.divisionId]));
  return players.filter((player) => {
    if (filter.teamId === 'free' && player.teamId !== null) return false;
    if (filter.teamId && filter.teamId !== 'free' && player.teamId !== filter.teamId) return false;
    if (filter.divisionId && filter.teamId !== 'free') {
      if (!player.teamId || divisionByTeam.get(player.teamId) !== filter.divisionId) return false;
    }
    if (search) {
      const text = `${player.firstName} ${player.lastName} #${player.jerseyNumber ?? ''}`.toLowerCase();
      if (!text.includes(search)) return false;
    }
    return true;
  });
}

// ── Teams and divisions ──────────────────────────────────────────────────────

export const leagueMembershipInputSchema = z.object({ leagueId: uuid, membershipId: uuid });
export const leagueDivisionIdInputSchema = z.object({ leagueId: uuid, divisionId: uuid });

export const addLeagueDivisionInputSchema = z.object({
  leagueId: uuid,
  name: z.string({ required_error: 'Name the division.' }).trim().min(1, 'Name the division.').max(80, 'Keep the name to 80 characters.'),
});
export type AddLeagueDivisionInput = z.input<typeof addLeagueDivisionInputSchema>;

/** Moves a team into a division of the same league, or out of every division (`null`). */
export const setLeagueTeamDivisionInputSchema = leagueMembershipInputSchema.extend({ divisionId: uuid.nullable() });
export type SetLeagueTeamDivisionInput = z.infer<typeof setLeagueTeamDivisionInputSchema>;

export const setLeagueTeamActiveInputSchema = leagueMembershipInputSchema.extend({ isActive: z.boolean() });
export type SetLeagueTeamActiveInput = z.infer<typeof setLeagueTeamActiveInputSchema>;

/** A team's seat in the league: a platform team or an opponent team the league tracks. */
export const leagueTeamMembershipSchema = z.object({
  membershipId: z.string(),
  name: z.string(),
  organization: z.string().nullable(),
  divisionId: z.string().nullable(),
  isOpponentTeam: z.boolean(),
  isActive: z.boolean(),
});
export type LeagueTeamMembership = z.infer<typeof leagueTeamMembershipSchema>;

/** The league's teams (active and inactive) and divisions, with what the viewer can change. */
export const leagueTeamsResponseSchema = z.object({
  league: z.object({ id: z.string(), name: z.string() }),
  /** League admins move, activate, deactivate and remove teams. */
  canEditTeams: z.boolean(),
  /** Any league staff member adds and removes divisions. */
  canEditDivisions: z.boolean(),
  teams: z.array(leagueTeamMembershipSchema),
  divisions: z.array(leagueAdminDivisionSchema),
});
export type LeagueTeamsResponse = z.infer<typeof leagueTeamsResponseSchema>;

export const leagueDivisionWriteResponseSchema = z.object({ divisionId: z.string() });
export type LeagueDivisionWriteResponse = z.infer<typeof leagueDivisionWriteResponseSchema>;

export const leagueTeamWriteResponseSchema = z.object({ membershipId: z.string() });
export type LeagueTeamWriteResponse = z.infer<typeof leagueTeamWriteResponseSchema>;

/** Teams grouped by division in the divisions' order, then those in none ("No division"). */
export function groupLeagueTeamsByDivision(
  teams: LeagueTeamMembership[],
  divisions: LeagueAdminDivision[],
): Array<{ divisionId: string | null; name: string; teams: LeagueTeamMembership[] }> {
  const known = new Set(divisions.map((division) => division.id));
  const groups: Array<{ divisionId: string | null; name: string; teams: LeagueTeamMembership[] }> = divisions.map((division) => ({
    divisionId: division.id,
    name: division.name,
    teams: teams.filter((team) => team.divisionId === division.id),
  }));
  const unassigned = teams.filter((team) => !team.divisionId || !known.has(team.divisionId));
  if (unassigned.length > 0) groups.push({ divisionId: null, name: 'No division', teams: unassigned });
  return groups;
}

// ── Scoring settings ─────────────────────────────────────────────────────────

/** Save the league's scoring settings: the whole blob, as the web form saves it. */
export const saveLeagueScoringSettingsInputSchema = leagueAdminInputSchema.extend({ settings: leagueScoringSettingsSchema });
export type SaveLeagueScoringSettingsInput = z.infer<typeof saveLeagueScoringSettingsInputSchema>;

/** A system pitch-count ruleset a league can make its default. */
export const pitchRuleOptionSchema = z.object({ id: z.string(), label: z.string() });
export type PitchRuleOption = z.infer<typeof pitchRuleOptionSchema>;

/** GET …/scoring-settings: the settings merged with the defaults, and whether the viewer may save them. */
export const leagueScoringSettingsResponseSchema = z.object({
  league: z.object({ id: z.string(), name: z.string() }),
  canEdit: z.boolean(),
  settings: leagueScoringSettingsSchema,
  pitchRuleOptions: z.array(pitchRuleOptionSchema),
});
export type LeagueScoringSettingsResponse = z.infer<typeof leagueScoringSettingsResponseSchema>;

export const saveLeagueScoringSettingsResponseSchema = z.object({ settings: leagueScoringSettingsSchema });
export type SaveLeagueScoringSettingsResponse = z.infer<typeof saveLeagueScoringSettingsResponseSchema>;

/** "NFHS (ages 13–18)", or the rule's name alone when it has no age range. */
export function pitchRuleOptionLabel(rule: { rule_name: string; age_min: number | null; age_max: number | null }): string {
  return rule.age_min != null && rule.age_max != null ? `${rule.rule_name} (ages ${rule.age_min}–${rule.age_max})` : rule.rule_name;
}

// ── League staff ─────────────────────────────────────────────────────────────

export const LEAGUE_STAFF_ROLES = ['league_admin', 'league_manager'] as const;
export type LeagueStaffRole = (typeof LEAGUE_STAFF_ROLES)[number];

export const LEAGUE_STAFF_ROLE_LABELS: Record<LeagueStaffRole, string> = {
  league_admin: 'Admin',
  league_manager: 'Manager',
};

export const leagueStaffIdInputSchema = z.object({ leagueId: uuid, staffId: uuid });
export type LeagueStaffIdInput = z.infer<typeof leagueStaffIdInputSchema>;

export const leagueStaffMemberSchema = z.object({
  staffId: z.string(),
  userId: z.string(),
  role: z.enum(LEAGUE_STAFF_ROLES),
  name: z.string(),
  email: z.string().nullable(),
  /** The viewer's own seat, which they can't remove. */
  isYou: z.boolean(),
  /** Seat granted by the league's organization; removed from the organization, not here. */
  orgGranted: z.boolean().optional(),
});
export type LeagueStaffMember = z.infer<typeof leagueStaffMemberSchema>;

/** GET …/staff: the league's active staff, admins first. League admins only, as on the web. */
export const leagueStaffResponseSchema = z.object({
  league: z.object({ id: z.string(), name: z.string() }),
  staff: z.array(leagueStaffMemberSchema),
});
export type LeagueStaffResponse = z.infer<typeof leagueStaffResponseSchema>;

export const leagueStaffWriteResponseSchema = z.object({ staffId: z.string() });
export type LeagueStaffWriteResponse = z.infer<typeof leagueStaffWriteResponseSchema>;

// ── League-managed teams ─────────────────────────────────────────────────────

/** A real team run by the league (no team members) until a coach joins. */
export const createLeagueManagedTeamInputSchema = z.object({
  leagueId: uuid,
  name: z.string().trim().min(1, 'Team name is required').max(100),
  divisionId: uuid.optional(),
});
export type CreateLeagueManagedTeamInput = z.infer<typeof createLeagueManagedTeamInputSchema>;

export const setLeagueSchedulesGamesInputSchema = z.object({
  leagueId: uuid,
  schedulesGames: z.boolean(),
});
export type SetLeagueSchedulesGamesInput = z.infer<typeof setLeagueSchedulesGamesInputSchema>;

export const setLeaguePlayersMayBeMinorsInputSchema = z.object({
  leagueId: uuid,
  playersMayBeMinors: z.boolean(),
});
export type SetLeaguePlayersMayBeMinorsInput = z.infer<typeof setLeaguePlayersMayBeMinorsInputSchema>;

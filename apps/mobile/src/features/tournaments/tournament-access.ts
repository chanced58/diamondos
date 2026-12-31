import { Feature, SubscriptionTier, isHeadCoachOrAdRole } from '@baseball/shared';
import type { TeamMembership } from '../teams/team-memberships';

/**
 * Which tournaments and teams the phone offers, from the plan features `/me`
 * gives each team. Each tournament follows its own team's plan, whichever team
 * is active; the `create_tournament` RPC holds the rule for creating one.
 */

type Seat = Pick<TeamMembership, 'teamId' | 'role' | 'isCoach' | 'isTournamentTeam' | 'tier' | 'features'>;

const hasTournaments = (seat: Pick<TeamMembership, 'features'>) => seat.features.includes(Feature.TOURNAMENTS);

function teamsWithTournaments(memberships: Pick<TeamMembership, 'teamId' | 'features'>[]): Set<string> {
  return new Set(memberships.filter(hasTournaments).map((seat) => seat.teamId));
}

/** The tournaments whose team has them on its plan. */
export function tournamentsForTeams<T extends { teamIds: string[] }>(
  tournaments: T[],
  memberships: Pick<TeamMembership, 'teamId' | 'features'>[],
): T[] {
  const teams = teamsWithTournaments(memberships);
  return tournaments.filter((tournament) => tournament.teamIds.some((id) => teams.has(id)));
}

/** The teams, of those the user heads, that may be entered in a tournament. */
export function enterableTeams<T extends { id: string }>(
  options: T[],
  memberships: Pick<TeamMembership, 'teamId' | 'features'>[],
): T[] {
  const teams = teamsWithTournaments(memberships);
  return options.filter((option) => teams.has(option.id));
}

/**
 * Whether a team may be on only the Starter its tournament gives it, which
 * creates no further teams. Above Starter the plan is the team's own or its
 * league's; an unknown tier counts as the tournament's.
 */
function mayBeOnTournamentPlan(seat: Pick<TeamMembership, 'isTournamentTeam' | 'tier'>): boolean {
  return seat.isTournamentTeam && (seat.tier === null || seat.tier === SubscriptionTier.STARTER);
}

/** A coaching role on a team that has tournaments from more than a tournament. (Platform admins always may.) */
export function canCreateTournamentTeam(memberships: Seat[]): boolean {
  return memberships.some((seat) => seat.isCoach && hasTournaments(seat) && !mayBeOnTournamentPlan(seat));
}

/** The user has a team to enter, or may create one. (Platform admins always may.) */
export function canStartTournament(memberships: Seat[]): boolean {
  return canCreateTournamentTeam(memberships)
    || memberships.some((seat) => isHeadCoachOrAdRole(seat.role) && hasTournaments(seat));
}

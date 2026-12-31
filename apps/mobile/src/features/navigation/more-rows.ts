import { Feature } from '@baseball/shared';
import type { TeamMembership } from '../teams/team-memberships';

/** My Profile is for anyone who is a player on any of their teams, whichever team is active. */
export function isPlayerSomewhere(memberships: Pick<TeamMembership, 'role'>[]): boolean {
  return memberships.some((membership) => membership.role === 'player');
}

/** League, Tournaments and Facilities are for the active team's coaches and staff, not its players and parents. */
export function showsStaffRows(activeTeam: Pick<TeamMembership, 'role'> | null): boolean {
  return activeTeam !== null && activeTeam.role !== 'player' && activeTeam.role !== 'parent';
}

/** Tournaments follow their own team's plan, so the row shows when any team has them, whichever is active. */
export function showsTournaments(memberships: Pick<TeamMembership, 'features'>[]): boolean {
  return memberships.some((membership) => membership.features.includes(Feature.TOURNAMENTS));
}

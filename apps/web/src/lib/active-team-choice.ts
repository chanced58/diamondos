import { TEAM_ROLE_LABELS, UserRole } from '@baseball/shared';

/**
 * Which team the web app treats as the user's active team.
 *
 * The `active-team-id` cookie (set by the middleware on any /teams/[id]/*
 * visit, kept 30 days) only picks among the teams the user is an active
 * member of. A platform admin, who holds no team seats, may enter any team
 * through it. Anyone else's cookie naming a team they are not on is ignored:
 * otherwise a league or organization admin who once opened a team, or a
 * coach removed from one, keeps seeing it as their own team.
 */
export type ActiveTeamChoice<T extends { id: string }> =
  | { kind: 'member'; team: T; role: string }
  | { kind: 'entered'; teamId: string }
  | null;

export function chooseActiveTeam<T extends { id: string }>(input: {
  memberTeams: Array<{ role: string; team: T | null }>;
  cookieTeamId: string | null | undefined;
  isPlatformAdmin: boolean;
}): ActiveTeamChoice<T> {
  const memberships = input.memberTeams.filter(
    (membership): membership is { role: string; team: T } => membership.team !== null,
  );

  if (input.cookieTeamId) {
    const picked = memberships.find((membership) => membership.team.id === input.cookieTeamId);
    if (picked) return { kind: 'member', team: picked.team, role: picked.role };
    if (input.isPlatformAdmin) return { kind: 'entered', teamId: input.cookieTeamId };
  }

  const [first] = memberships;
  return first ? { kind: 'member', team: first.team, role: first.role } : null;
}

const LEAGUE_ROLE_LABELS: Record<string, string> = {
  league_admin: 'League Admin',
  league_manager: 'League Manager',
};

/**
 * The role shown under the user's name in the sidebar: their role on the team
 * shown, else what they run (platform, organization, league). Undefined when
 * they hold none of these.
 */
export function sidebarRoleLabel(input: {
  teamRole: string | null;
  isPlatformAdmin: boolean;
  isOrganizationAdmin: boolean;
  leagueRole: string | null;
}): string | undefined {
  if (input.teamRole) {
    return TEAM_ROLE_LABELS[input.teamRole as UserRole] ?? input.teamRole;
  }
  if (input.isPlatformAdmin) return 'Admin';
  if (input.isOrganizationAdmin) return 'Organization Admin';
  if (input.leagueRole) return LEAGUE_ROLE_LABELS[input.leagueRole];
  return undefined;
}

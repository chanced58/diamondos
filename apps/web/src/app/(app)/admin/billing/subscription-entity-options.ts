export interface EntityOption {
  id: string;
  name: string;
}

export interface SubscriptionEntityInput {
  teams: EntityOption[];
  leagues: Array<EntityOption & { organizationId: string | null }>;
  organizations: Array<EntityOption & { autoCreated: boolean | null }>;
  /** Teams with an active `league_members` row. */
  teamIdsInLeagues: Iterable<string>;
}

export interface SubscriptionEntityOptions {
  teams: EntityOption[];
  leagues: EntityOption[];
  organizations: EntityOption[];
}

/**
 * What a new subscription can be set up for: only the top of each billing
 * tree. Real organizations (not a league's automatic one-league organization),
 * leagues in no real organization (their automatic organization's plan is
 * stored on the league anyway), and teams in no league. A team in a league,
 * or a league in a real organization, is billed through the level above it.
 */
export function subscriptionEntityOptions(input: SubscriptionEntityInput): SubscriptionEntityOptions {
  const realOrganizationIds = new Set(
    input.organizations.filter((organization) => organization.autoCreated !== true).map((organization) => organization.id),
  );
  const inLeague = new Set(input.teamIdsInLeagues);

  return {
    organizations: input.organizations
      .filter((organization) => realOrganizationIds.has(organization.id))
      .map(({ id, name }) => ({ id, name })),
    leagues: input.leagues
      .filter((league) => league.organizationId === null || !realOrganizationIds.has(league.organizationId))
      .map(({ id, name }) => ({ id, name })),
    teams: input.teams.filter((team) => !inLeague.has(team.id)).map(({ id, name }) => ({ id, name })),
  };
}

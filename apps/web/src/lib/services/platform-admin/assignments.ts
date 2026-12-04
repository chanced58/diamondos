/**
 * Which team each player is on, league by league, for the platform admin
 * Players list. Pure: the loader reads the rows, this joins them.
 */

export interface PlayerAssignmentInput {
  leagues: Array<{ id: string; name: string }>;
  /** Active league_members with a team_id. */
  memberTeams: Array<{ leagueId: string; teamId: string; teamName: string }>;
  /** Active player_team_memberships. */
  memberships: Array<{ playerId: string; teamId: string; jerseyNumber: string | null }>;
  /** league_players rows of players that are not guest-only. */
  registrations: Array<{ playerId: string; leagueId: string }>;
  players: Array<{ id: string; firstName: string; lastName: string; userId: string | null }>;
  proUserIds: Set<string>;
}

export interface PlayerAssignmentRow {
  playerId: string;
  name: string;
  jerseyNumber: string | null;
  leagueId: string;
  leagueName: string;
  /** null = Unassigned. */
  teamId: string | null;
  teamName: string | null;
  isPro: boolean;
}

/**
 * A player appears once per league in which they are registered or on a member
 * team. Their line shows the member team they hold an active membership on (the
 * first by team name if several), else Unassigned. Memberships on teams outside
 * the leagues produce no line. Sorted by last name, first name, league name.
 */
export function buildPlayerAssignments(input: PlayerAssignmentInput): PlayerAssignmentRow[] {
  const playersById = new Map(input.players.map((player) => [player.id, player]));
  const membershipsByPlayer = new Map<string, Map<string, string | null>>();
  for (const membership of input.memberships) {
    const teams = membershipsByPlayer.get(membership.playerId) ?? new Map<string, string | null>();
    teams.set(membership.teamId, membership.jerseyNumber);
    membershipsByPlayer.set(membership.playerId, teams);
  }
  const playersByTeam = new Map<string, string[]>();
  for (const membership of input.memberships) {
    const onTeam = playersByTeam.get(membership.teamId) ?? [];
    onTeam.push(membership.playerId);
    playersByTeam.set(membership.teamId, onTeam);
  }
  const registeredByLeague = new Map<string, Set<string>>();
  for (const registration of input.registrations) {
    const players = registeredByLeague.get(registration.leagueId) ?? new Set<string>();
    players.add(registration.playerId);
    registeredByLeague.set(registration.leagueId, players);
  }

  const rows: PlayerAssignmentRow[] = [];
  for (const league of input.leagues) {
    const teams = input.memberTeams
      .filter((team) => team.leagueId === league.id)
      .sort((a, b) => a.teamName.localeCompare(b.teamName));
    const playerIds = new Set(registeredByLeague.get(league.id) ?? []);
    for (const team of teams) {
      for (const playerId of playersByTeam.get(team.teamId) ?? []) playerIds.add(playerId);
    }

    for (const playerId of playerIds) {
      const player = playersById.get(playerId);
      if (!player) continue;
      const held = membershipsByPlayer.get(playerId);
      const team = teams.find((candidate) => held?.has(candidate.teamId)) ?? null;
      rows.push({
        playerId,
        name: `${player.firstName} ${player.lastName}`.trim(),
        jerseyNumber: team ? (held?.get(team.teamId) ?? null) : null,
        leagueId: league.id,
        leagueName: league.name,
        teamId: team?.teamId ?? null,
        teamName: team?.teamName ?? null,
        isPro: player.userId !== null && input.proUserIds.has(player.userId),
      });
    }
  }

  const lastNameOf = (row: PlayerAssignmentRow) => playersById.get(row.playerId)?.lastName ?? '';
  const firstNameOf = (row: PlayerAssignmentRow) => playersById.get(row.playerId)?.firstName ?? '';
  return rows.sort(
    (a, b) =>
      lastNameOf(a).localeCompare(lastNameOf(b)) ||
      firstNameOf(a).localeCompare(firstNameOf(b)) ||
      a.leagueName.localeCompare(b.leagueName),
  );
}

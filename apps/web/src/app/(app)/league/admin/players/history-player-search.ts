import type { HistoricalLeaguePlayer } from '@baseball/shared';

/** The players whose name or `#jersey` holds the search, case ignored; all of them for a blank search. */
export function filterHistoryPlayers(players: HistoricalLeaguePlayer[], search: string): HistoricalLeaguePlayer[] {
  const needle = search.trim().toLowerCase();
  if (!needle) return players;
  return players.filter((player) => {
    const jersey = player.jerseyNumber != null ? ` #${player.jerseyNumber}` : '';
    return `${player.firstName} ${player.lastName}${jersey}`.toLowerCase().includes(needle);
  });
}

/** "First Last #J — Team, Season", leaving out what the player lacks. */
export function historyPlayerLabel(player: HistoricalLeaguePlayer): string {
  const name = `${player.firstName} ${player.lastName}`.trim();
  const jersey = player.jerseyNumber != null ? ` #${player.jerseyNumber}` : '';
  const where = [player.lastTeamName, player.lastSeason].filter(Boolean).join(', ');
  return `${name}${jersey}${where ? ` — ${where}` : ''}`;
}

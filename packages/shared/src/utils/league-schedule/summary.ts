import type { ScheduleSettings } from '../../validation/league-schedule';
import type { PlannedGame } from './generate';
import { localMomentOf, zoneForField } from './local-time';
import { requiredMeetings, type ScheduleTeam } from './matchups';
import type { BookedGame, ScheduleField } from './types';

export type TeamScheduleSummary = {
  teamId: string;
  games: number;
  home: number;
  away: number;
  sameDivision: number;
  otherDivision: number;
  doubleheaders: number;
  required: number;
};

type CountedGame = { homeTeamId: string; awayTeamId: string; fieldId: string | null; startsAt: string };

function inSameDivision(a: ScheduleTeam | undefined, b: ScheduleTeam | undefined): boolean {
  return !!a && !!b && a.divisionId !== null && a.divisionId === b.divisionId;
}

/**
 * The draft's team table: each team's games (draft games plus booked games
 * that count toward matchups), home and away, division split, days with two or
 * more games, and the number of games the matchup settings require. `fields`
 * gives the local day for doubleheaders; without it a game's field zone falls
 * back to UTC.
 */
export function summarizeSchedule(
  teams: ScheduleTeam[],
  settings: ScheduleSettings,
  games: PlannedGame[],
  booked: BookedGame[],
  fields: ScheduleField[] = [],
): TeamScheduleSummary[] {
  const teamsById = new Map(teams.map((team) => [team.id, team]));
  const counted: CountedGame[] = [...games, ...booked.filter((game) => game.countsTowardMatchups)];

  return teams.map((team) => {
    const row: TeamScheduleSummary = {
      teamId: team.id,
      games: 0,
      home: 0,
      away: 0,
      sameDivision: 0,
      otherDivision: 0,
      doubleheaders: 0,
      required: teams
        .filter((other) => other.id !== team.id)
        .reduce((sum, other) => sum + requiredMeetings(team, other, settings.matchups), 0),
    };
    const gamesPerDay = new Map<string, number>();
    for (const game of counted) {
      const isHome = game.homeTeamId === team.id;
      if (!isHome && game.awayTeamId !== team.id) continue;
      const opponent = teamsById.get(isHome ? game.awayTeamId : game.homeTeamId);
      row.games += 1;
      if (isHome) row.home += 1;
      else row.away += 1;
      if (inSameDivision(team, opponent)) row.sameDivision += 1;
      else row.otherDivision += 1;
      const { localDate } = localMomentOf(game.startsAt, zoneForField(game.fieldId, fields));
      gamesPerDay.set(localDate, (gamesPerDay.get(localDate) ?? 0) + 1);
    }
    row.doubleheaders = [...gamesPerDay.values()].filter((count) => count >= 2).length;
    return row;
  });
}

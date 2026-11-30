import { dayNumberOf, localMomentOf, weekKeyOf, zoneForField } from './local-time';
import type { BookedGame, ScheduleField } from './types';

/** What placement tracks per team: games by day and week, doubleheaders, field and time use. */

export type Appearance = {
  opponent: string;
  startMs: number;
  endMs: number;
  fieldId: string | null;
};

export type TeamState = {
  perDay: Map<number, Appearance[]>;
  perWeek: Map<string, number>;
  doubleheaders: number;
  doubleheaderWeeks: Set<string>;
  doubleheaderWeekList: string[];
  fieldUse: Map<string, number>;
  startTimeUse: Map<string, number>;
};

export function newTeamState(): TeamState {
  return {
    perDay: new Map(),
    perWeek: new Map(),
    doubleheaders: 0,
    doubleheaderWeeks: new Set(),
    doubleheaderWeekList: [],
    fieldUse: new Map(),
    startTimeUse: new Map(),
  };
}

export function addAppearance(
  state: TeamState,
  appearance: Appearance,
  dayNumber: number,
  weekKey: string,
) {
  const sameDay = state.perDay.get(dayNumber) ?? [];
  if (sameDay.length === 1) {
    state.doubleheaders += 1;
    state.doubleheaderWeeks.add(weekKey);
    state.doubleheaderWeekList.push(weekKey);
  }
  state.perDay.set(dayNumber, [...sameDay, appearance]);
  state.perWeek.set(weekKey, (state.perWeek.get(weekKey) ?? 0) + 1);
}

export function initialTeamStates(
  teamIds: string[],
  booked: BookedGame[],
  fields: ScheduleField[],
) {
  const states = new Map(teamIds.map((id) => [id, newTeamState()]));
  for (const game of booked) {
    const local = localMomentOf(game.startsAt, zoneForField(game.fieldId, fields));
    const startMs = Date.parse(game.startsAt);
    const endMs = Date.parse(game.endsAt);
    for (const [team, opponent] of [
      [game.homeTeamId, game.awayTeamId],
      [game.awayTeamId, game.homeTeamId],
    ]) {
      const state = states.get(team);
      if (!state) continue;
      addAppearance(
        state,
        { opponent, startMs, endMs, fieldId: game.fieldId },
        dayNumberOf(local.localDate),
        weekKeyOf(local.localDate),
      );
    }
  }
  return states;
}

export type ScheduleField = { id: string; timeZone: string };

/** `startsAt` / `endsAt` are ISO instants; `weekKey` is the Monday (local date) of the slot's week. */
export type ScheduleSlot = { fieldId: string; startsAt: string; endsAt: string; localDate: string; weekKey: string };

export type BookedGame = {
  fieldId: string | null;
  homeTeamId: string;
  awayTeamId: string;
  startsAt: string;
  endsAt: string;
  countsTowardMatchups: boolean;
};

import { dayNumberOf, localMomentOf, zoneForField } from './local-time';
import type { ScheduleField, ScheduleSlot } from './types';

/** Slots prepared for placement: local day, start time, neighbouring weeks and overlaps. */

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export type PlacementSlot = ScheduleSlot & {
  startMs: number;
  endMs: number;
  dayNumber: number;
  /** Local start time on the field's clock, for spreading teams across early and late slots. */
  time: string;
  previousWeekKey: string;
  nextWeekKey: string;
  /** Indexes of other slots on the same field that overlap this one. */
  overlapping: number[];
  /** Index of the first slot in this slot's run of consecutive slots on the same local day. */
  dayRunStart: number;
};

function shiftWeek(weekKey: string, days: number): string {
  return new Date(Date.parse(`${weekKey}T12:00:00Z`) + days * MS_PER_DAY)
    .toISOString()
    .slice(0, 10);
}

export function toPlacementSlots(slots: ScheduleSlot[], fields: ScheduleField[]): PlacementSlot[] {
  const placementSlots = slots.map((slot) => ({
    ...slot,
    startMs: Date.parse(slot.startsAt),
    endMs: Date.parse(slot.endsAt),
    dayNumber: dayNumberOf(slot.localDate),
    time: localMomentOf(slot.startsAt, zoneForField(slot.fieldId, fields)).time,
    previousWeekKey: shiftWeek(slot.weekKey, -7),
    nextWeekKey: shiftWeek(slot.weekKey, 7),
    overlapping: [] as number[],
    dayRunStart: 0,
  }));
  placementSlots.forEach((slot, index) => {
    const previous = placementSlots[index - 1];
    slot.dayRunStart =
      previous && previous.dayNumber === slot.dayNumber ? previous.dayRunStart : index;
  });
  const indexesByField = new Map<string, number[]>();
  placementSlots.forEach((slot, index) => {
    const indexes = indexesByField.get(slot.fieldId);
    if (indexes) indexes.push(index);
    else indexesByField.set(slot.fieldId, [index]);
  });
  for (const indexes of indexesByField.values()) {
    for (let i = 0; i < indexes.length; i += 1) {
      const slot = placementSlots[indexes[i]];
      for (
        let j = i + 1;
        j < indexes.length && placementSlots[indexes[j]].startMs < slot.endMs;
        j += 1
      ) {
        slot.overlapping.push(indexes[j]);
        placementSlots[indexes[j]].overlapping.push(indexes[i]);
      }
    }
  }
  return placementSlots;
}

/** The distinct local days that have a slot, in order (as day numbers). */
export function playDaysOf(slots: PlacementSlot[]): number[] {
  return [...new Set(slots.map((slot) => slot.dayNumber))].sort((a, b) => a - b);
}

/** Round n of r aims at play day n × (days − 1) ÷ (r − 1), so the last round lands on the last day. */
export function roundTargetDay(
  roundIndex: number,
  roundCount: number,
  playDays: number[],
): number | null {
  if (playDays.length === 0) return null;
  if (roundCount <= 1) return playDays[0];
  return playDays[Math.round((roundIndex * (playDays.length - 1)) / (roundCount - 1))];
}

import { utcToZonedDateTime, zonedDateTimeToUtc } from './date';

/**
 * Pure helpers for league announcements and sponsor ads: their date windows,
 * whether one shows now, the slideshow's next slide, and where the two blocks
 * sit among the league home's sections (the same on web and mobile).
 */

export interface PromotionInstants {
  startsAt: string | null;
  endsAt: string | null;
}

export type PromotionStatus = 'showing' | 'scheduled' | 'ended';

/** The calendar day after a "YYYY-MM-DD" date. */
function dayAfter(date: string): string {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
}

/**
 * The instants for dates entered in `timeZone`: from the start of the start
 * date, through the end of the end date (stored as the next midnight, exclusive).
 */
export function promotionWindow(input: { startsOn: string | null; endsOn: string | null; timeZone: string }): PromotionInstants {
  return {
    startsAt: input.startsOn ? zonedDateTimeToUtc(input.startsOn, '00:00', input.timeZone) : null,
    endsAt: input.endsOn ? zonedDateTimeToUtc(dayAfter(input.endsOn), '00:00', input.timeZone) : null,
  };
}

/** The dates as they were entered, read back in the zone they were entered in. */
export function promotionDatesForForm(input: PromotionInstants & { timeZone: string }): {
  startsOn: string | null;
  endsOn: string | null;
} {
  return {
    startsOn: input.startsAt ? utcToZonedDateTime(input.startsAt, input.timeZone).date : null,
    endsOn: input.endsAt ? utcToZonedDateTime(new Date(new Date(input.endsAt).getTime() - 1), input.timeZone).date : null,
  };
}

/** Whether an item shows at `now`: started (or no start) and not yet ended (end exclusive). */
export function isPromotionCurrent(item: PromotionInstants, now: Date): boolean {
  return promotionStatus(item, now) === 'showing';
}

export function promotionStatus(item: PromotionInstants, now: Date): PromotionStatus {
  const ms = now.getTime();
  if (item.endsAt && new Date(item.endsAt).getTime() <= ms) return 'ended';
  if (item.startsAt && new Date(item.startsAt).getTime() > ms) return 'scheduled';
  return 'showing';
}

/** The slide after (or before) `current`, wrapping; 0 with one slide or none. */
export function nextSlideIndex(current: number, count: number, step: 1 | -1): number {
  if (count <= 1) return 0;
  return (((current + step) % count) + count) % count;
}

/**
 * The league home's section ids with the two blocks placed: announcements
 * right after the hero (first without one), sponsors right after the standings
 * (else right after announcements).
 */
export function withPromotionBlocks(sectionIds: readonly string[]): string[] {
  const ids = sectionIds.filter((id) => id !== 'announcements' && id !== 'sponsors');
  const heroAt = ids.indexOf('hero');
  ids.splice(heroAt + 1, 0, 'announcements');
  const standingsAt = ids.indexOf('standings');
  const sponsorsAfter = standingsAt >= 0 ? standingsAt : ids.indexOf('announcements');
  ids.splice(sponsorsAfter + 1, 0, 'sponsors');
  return ids;
}

/** A page left open checks again at least this often, however far off the next change is. */
const MAX_REFRESH_DELAY_MS = 24 * 60 * 60 * 1000;
/** Refresh a moment after the change, so the server sees it as passed. */
const REFRESH_SLACK_MS = 1000;

/** The earliest start or end still ahead of `now` among the items, or null when nothing changes later. */
export function nextPromotionChange(items: readonly PromotionInstants[], now: Date): string | null {
  const ms = now.getTime();
  let next: number | null = null;
  for (const item of items) {
    for (const instant of [item.startsAt, item.endsAt]) {
      if (!instant) continue;
      const at = new Date(instant).getTime();
      if (at > ms && (next === null || at < next)) next = at;
    }
  }
  return next === null ? null : new Date(next).toISOString();
}

/**
 * How long an open league home waits before reloading its announcements and
 * sponsor ads: until just after the next change (an ad starting or ending),
 * at most a day. Null when nothing changes or the time is unreadable.
 */
export function promotionRefreshDelay(changeAt: string | null | undefined, now: Date): number | null {
  if (!changeAt) return null;
  const at = Date.parse(changeAt);
  if (Number.isNaN(at)) return null;
  return Math.min(Math.max(at - now.getTime(), 0) + REFRESH_SLACK_MS, MAX_REFRESH_DELAY_MS);
}

import type { Href } from 'expo-router';
import { utcToZonedDateTime } from '@baseball/shared';
import { matchupLabel, statusBadge } from '../games/game-detail-view';
import { RUN_STATUS_LABELS } from '../practices/practice-format';

/**
 * Pure merge/normalise logic for the Schedule tab, extracted out of
 * `ScheduleList.tsx` so it is directly testable without standing up
 * WatermelonDB, Supabase, or React Native Testing Library — per the pattern
 * `fetch-game-events.ts` already uses for score.tsx (see its file header).
 *
 * Schedule merges three sources with very different failure/offline
 * characteristics:
 *  - games: read from WatermelonDB (offline-capable, mirrored locally).
 *  - practices, events (team_events): read from Supabase (online-only —
 *    neither table is in the sync engine's pull payload).
 *
 * `buildScheduleState` takes each source as an already-resolved
 * `ScheduleFetchOutcome` (success-with-rows, or failed) and decides:
 *  - the merged, sorted `items` list (only from sources that succeeded),
 *  - whether to show the full-page error (nothing at all to show), or
 *  - an inline partial-failure banner (some items to show, but not all
 *    sources came back).
 *
 * H4 (the finding this fixes): the screen used to swallow every fetch error
 * with `console.warn` and fall through to `data ?? []`, so a coach offline
 * saw "No upcoming events." instead of an error. `buildScheduleState` is the
 * seam that makes that distinction explicit and testable.
 */

export type ScheduleItemKind = 'game' | 'practice' | 'event';

export interface ScheduleItem {
  id: string;
  kind: ScheduleItemKind;
  /** ISO 8601 string — always, regardless of source. Games arrive from
   * WatermelonDB as a Unix-ms number and must be normalised before reaching
   * this type, because the merged list is sorted with `localeCompare`. */
  startsAt: string;
  /** IANA zone to show startsAt in (games only); absent = the device zone. */
  timeZone?: string | null;
  title: string;
  detail: string | null;
  /** Short badge shown beside the item, e.g. "Tournament" for a game played
   * in a tournament, so it stands out from regular-season games. */
  tag?: string | null;
  href?: Href;
}

/** The subset of a WatermelonDB `Game` row `mapGameToScheduleItem` needs. */
export interface ScheduleGameRow {
  remoteId: string;
  teamId: string;
  opponentName: string;
  /** Unix ms — `Game.scheduledAt`'s WatermelonDB type. */
  scheduledAt: number;
  /** `Game.timeZone` — the zone the coach scheduled the game in. */
  timeZone?: string | null;
  status: string;
  /** Set when the game belongs to a tournament (`Game.tournamentId`). */
  tournamentId?: string | null;
  /** `Game.locationType` / `Game.neutralHomeTeam` — decide "vs" or "@". */
  locationType?: string | null;
  neutralHomeTeam?: string | null;
}

export interface SchedulePracticeRow {
  id: string;
  scheduled_at: string;
  location: string | null;
  run_status: string;
}

export interface ScheduleEventRow {
  id: string;
  starts_at: string;
  title: string;
  location: string | null;
}

const PRACTICE_STATUS_LABELS: Record<string, string> = { not_started: 'Not started', ...RUN_STATUS_LABELS };

export function mapGameToScheduleItem(game: ScheduleGameRow): ScheduleItem {
  return {
    id: `game:${game.remoteId}`,
    kind: 'game',
    startsAt: new Date(game.scheduledAt).toISOString(),
    timeZone: game.timeZone ?? null,
    title: `Game ${matchupLabel(game.opponentName, game.locationType, game.neutralHomeTeam)}`,
    detail: statusBadge(game.status as Parameters<typeof statusBadge>[0])?.label ?? game.status,
    tag: game.tournamentId ? 'Tournament' : null,
    // Every game opens its detail screen, as in the Games list.
    href: { pathname: '/(tabs)/schedule/games/[gameId]', params: { gameId: game.remoteId } } as const,
  };
}

/** Coaches open a practice's attendance; everyone else their practice card. */
export function mapPracticeToScheduleItem(practice: SchedulePracticeRow, isCoach = false): ScheduleItem {
  return {
    id: `practice:${practice.id}`,
    kind: 'practice',
    startsAt: practice.scheduled_at,
    title: 'Practice',
    detail: practice.location ?? PRACTICE_STATUS_LABELS[practice.run_status] ?? practice.run_status,
    href: {
      pathname: isCoach ? '/(tabs)/more/practices/[practiceId]/attendance' : '/(tabs)/more/practices/[practiceId]/card',
      params: { practiceId: practice.id },
    } as const,
  };
}

export function mapEventToScheduleItem(event: ScheduleEventRow): ScheduleItem {
  return {
    id: `event:${event.id}`,
    kind: 'event',
    startsAt: event.starts_at,
    title: event.title,
    detail: event.location,
    href: { pathname: '/(tabs)/schedule/events/[eventId]', params: { eventId: event.id } } as const,
  };
}

/** The calendar day an item falls on, in its own zone (games) or the device's. */
export function scheduleItemDateKey(item: ScheduleItem, deviceZone: string | null): string {
  return utcToZonedDateTime(item.startsAt, item.timeZone ?? deviceZone).date;
}

/** One source's resolved outcome: the rows it produced (empty on failure)
 * plus whether it failed. Callers resolve their own fetch (WatermelonDB
 * `.fetch()` try/catch, or a Supabase `{ data, error }` response) into this
 * shape before calling `buildScheduleState`. */
export interface ScheduleFetchOutcome<T> {
  data: T[];
  failed: boolean;
}

export interface BuildScheduleStateParams {
  games: ScheduleFetchOutcome<ScheduleGameRow>;
  practices: ScheduleFetchOutcome<SchedulePracticeRow>;
  events: ScheduleFetchOutcome<ScheduleEventRow>;
  /** Decides where a practice opens (see `mapPracticeToScheduleItem`). */
  isCoach?: boolean;
}

export interface ScheduleState {
  items: ScheduleItem[];
  /** Set when there is nothing at all to show — replaces the whole list
   * with the full-page error state. */
  fullPageError: string | null;
  /** Set when some items loaded but not everything did — rendered as an
   * inline banner above the (non-empty) list. */
  partialError: string | null;
}

export const SCHEDULE_FULL_PAGE_ERROR = "Couldn't load your schedule.";

/** Names of the three schedule sources, in the order the partial-error
 * banner lists them when more than one fails. */
type ScheduleSourceName = 'games' | 'practices' | 'events';

const SCHEDULE_SOURCE_LABELS: Record<ScheduleSourceName, string> = {
  games: 'Games',
  practices: 'Practices',
  events: 'Events',
};

function joinWithAnd(labels: string[]): string {
  if (labels.length <= 1) return labels.join('');
  if (labels.length === 2) return `${labels[0]} and ${labels[1]}`;
  return `${labels.slice(0, -1).join(', ')}, and ${labels[labels.length - 1]}`;
}

/**
 * Builds the inline partial-failure banner copy from the sources that
 * actually failed, instead of a fixed "Practices and events couldn't be
 * loaded." string that was wrong whenever games failed alone, or only one
 * of practices/events failed.
 */
export function buildSchedulePartialError(failedSources: ScheduleSourceName[]): string {
  const labels = failedSources.map((source) => SCHEDULE_SOURCE_LABELS[source]);
  return `${joinWithAnd(labels)} couldn't be loaded.`;
}

export function buildScheduleState({
  games,
  practices,
  events,
  isCoach = false,
}: BuildScheduleStateParams): ScheduleState {
  const items = [
    ...games.data.map(mapGameToScheduleItem),
    ...practices.data.map((practice) => mapPracticeToScheduleItem(practice, isCoach)),
    ...events.data.map(mapEventToScheduleItem),
  ].sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));

  const failedSources: ScheduleSourceName[] = [];
  if (games.failed) failedSources.push('games');
  if (practices.failed) failedSources.push('practices');
  if (events.failed) failedSources.push('events');

  if (failedSources.length === 0) {
    return { items, fullPageError: null, partialError: null };
  }
  if (items.length === 0) {
    return { items, fullPageError: SCHEDULE_FULL_PAGE_ERROR, partialError: null };
  }
  return { items, fullPageError: null, partialError: buildSchedulePartialError(failedSources) };
}

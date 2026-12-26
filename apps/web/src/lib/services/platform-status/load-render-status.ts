import 'server-only';
import { reportError } from '@/lib/errors/report-error';
import { periodWindow, type PeriodWindow } from './period';
import {
  createRenderClient,
  type RenderClient,
  type RenderDeploy,
  type RenderEvent,
  type RenderFailure,
  type RenderResult,
  type RenderService,
} from './render-client';
import type { MetricSeries, Section } from './types';

type EventList = { events: RenderEvent[]; truncated: boolean };

export interface RenderStatus {
  service: Section<RenderService>;
  memory: Section<MetricSeries[]>;
  memoryLimit: Section<MetricSeries[]>;
  /** The last hour by the minute, whatever the period: what the memory tile reads. */
  memoryNow: Section<MetricSeries[]>;
  memoryLimitNow: Section<MetricSeries[]>;
  cpu: Section<MetricSeries[]>;
  cpuLimit: Section<MetricSeries[]>;
  requests: Section<MetricSeries[]>;
  deploys: Section<RenderDeploy[]>;
  events: Section<EventList>;
  /**
   * The newest `server_failed` of the last 24 hours, null when there was none. Render's event
   * order is undocumented, so a list cut at 100 may not hold the newest failure.
   */
  lastFailureAt: Section<string | null>;
}

export type RenderSection =
  | { connected: true; status: RenderStatus }
  | { connected: false; message: string };

const FAILURE_MESSAGES: Record<RenderFailure, string> = {
  not_connected: "Render isn't connected.",
  refused: 'Render refused the key.',
  rate_limited: 'Render is limiting requests. Wait a minute, then refresh.',
  timeout: 'Render took too long to answer.',
  unexpected_answer: "Render's answer wasn't in the expected form.",
  failed: "This couldn't be read from Render.",
};

/** Turns reads into sections, collecting the failures so that one cause is reported once. */
function sectionReader() {
  const partsByReason = new Map<RenderFailure, string[]>();

  return {
    section<T>(part: string, result: RenderResult<T>): Section<T> {
      if (result.ok) return result;
      partsByReason.set(result.reason, [...(partsByReason.get(result.reason) ?? []), part]);
      return { ok: false, message: FAILURE_MESSAGES[result.reason] };
    },
    reportFailures(): void {
      for (const [reason, parts] of partsByReason) {
        reportError(
          'admin.status',
          new Error(`Render read failed: ${reason} (${parts.join(', ')})`),
        );
      }
    },
  };
}

/** A list that was cut short and shows no failure can't say there was none. */
function lastFailure(list: Section<EventList>, since: string): Section<string | null> {
  if (!list.ok) return list;

  const sinceMs = Date.parse(since);
  let newest: string | null = null;
  for (const event of list.data.events) {
    const at = Date.parse(event.at);
    if (event.type !== 'server_failed' || at < sinceMs) continue;
    if (newest === null || at > Date.parse(newest)) newest = event.at;
  }

  if (newest === null && list.data.truncated) {
    return { ok: false, message: 'There were too many events to check them all for failures.' };
  }
  return { ok: true, data: newest };
}

export async function loadRenderStatus(
  window: PeriodWindow,
  now: Date,
  client: RenderResult<RenderClient> = createRenderClient(),
): Promise<RenderSection> {
  if (!client.ok) {
    const variables = client.missing?.join(' and ');
    return {
      connected: false,
      message: `Render isn't connected. Set ${variables} on the web service.`,
    };
  }

  const render = client.data;
  const lastDay = periodWindow('24h', now);
  const lastHour = periodWindow('1h', now);
  // A shorter period misses failures, and a longer one can be cut short by older events.
  const needsLastDay = window.start !== lastDay.start;
  // A longer period's samples are too far apart to say what is happening now.
  const needsLastHour = window.start !== lastHour.start;

  const [
    service,
    memory,
    memoryLimit,
    hourMemory,
    hourMemoryLimit,
    cpu,
    cpuLimit,
    requests,
    deploys,
    events,
    lastDayEvents,
  ] = await Promise.all([
    render.service(),
    render.metric('memory', window),
    render.metric('memory-limit', window),
    needsLastHour ? render.metric('memory', lastHour) : null,
    needsLastHour ? render.metric('memory-limit', lastHour) : null,
    render.metric('cpu', window),
    render.metric('cpu-limit', window),
    render.metric('http-requests', window),
    render.deploys(),
    render.events(window),
    needsLastDay ? render.events(lastDay) : null,
  ]);

  const { section, reportFailures } = sectionReader();
  const serviceSection = section('service', service);
  const memorySection = section('memory', memory);
  const memoryLimitSection = section('memory-limit', memoryLimit);
  const memoryNow = hourMemory ? section('current memory', hourMemory) : memorySection;
  const memoryLimitNow = hourMemoryLimit
    ? section('current memory-limit', hourMemoryLimit)
    : memoryLimitSection;
  const cpuSection = section('cpu', cpu);
  const cpuLimitSection = section('cpu-limit', cpuLimit);
  const requestsSection = section('requests', requests);
  const deploysSection = section('deploys', deploys);
  const eventsSection = section('events', events);
  const failureSource = lastDayEvents ? section('last failure', lastDayEvents) : eventsSection;
  reportFailures();

  return {
    connected: true,
    status: {
      service: serviceSection,
      memory: memorySection,
      memoryLimit: memoryLimitSection,
      memoryNow,
      memoryLimitNow,
      cpu: cpuSection,
      cpuLimit: cpuLimitSection,
      requests: requestsSection,
      deploys: deploysSection,
      events: eventsSection,
      lastFailureAt: lastFailure(failureSource, lastDay.start),
    },
  };
}

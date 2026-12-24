import 'server-only';
import { z } from 'zod';
import type { PeriodWindow } from './period';
import type { MetricSeries } from './types';

/**
 * Read-only calls to Render's API. A failed call gives only a fixed reason: the key, Render's answer
 * and the caught error stay here.
 */

export type RenderFailure =
  | 'not_connected'
  | 'refused'
  | 'rate_limited'
  | 'timeout'
  | 'unexpected_answer'
  | 'failed';
export type RenderResult<T> =
  | { ok: true; data: T }
  | { ok: false; reason: RenderFailure; missing?: string[] };

export type RenderMetric = 'memory' | 'memory-limit' | 'cpu' | 'cpu-limit' | 'http-requests';

export interface RenderService {
  name: string;
  suspended: boolean;
  plan: string | null;
  region: string | null;
}

export interface RenderDeploy {
  id: string;
  status: string;
  trigger: string | null;
  commit: string | null;
  at: string;
}

export interface RenderEvent {
  id: string;
  at: string;
  type: string;
  label: string;
  detail: string | null;
}

export interface RenderClient {
  service(): Promise<RenderResult<RenderService>>;
  metric(name: RenderMetric, window: PeriodWindow): Promise<RenderResult<MetricSeries[]>>;
  deploys(): Promise<RenderResult<RenderDeploy[]>>;
  events(
    window: PeriodWindow,
  ): Promise<RenderResult<{ events: RenderEvent[]; truncated: boolean }>>;
}

const BASE_URL = 'https://api.render.com/v1';
const TIMEOUT_MS = 5000;
const DEPLOY_LIMIT = 10;
const EVENT_LIMIT = 100;
const TEXT_LIMIT = 120;

const EVENT_LABELS: Record<string, string> = {
  deploy_started: 'Deploy started',
  deploy_ended: 'Deploy ended',
  build_ended: 'Build ended',
  server_failed: 'Server failed',
  server_restarted: 'Server restarted',
  server_available: 'Server available',
  server_hardware_failure: 'Server hardware failure',
};

/** The date is checked first, because `Date.parse` also reads text like "2026" or "Foo 12". */
const timestampSchema = z
  .string()
  .refine((text) => /^\d{4}-\d{2}-\d{2}/.test(text) && !Number.isNaN(Date.parse(text)));

/** A time that may not have come yet: missing, null or empty. */
const optionalTimestampSchema = z
  .union([z.literal('').transform(() => null), timestampSchema])
  .nullish();

const serviceSchema = z.object({
  name: z.string(),
  suspended: z.enum(['suspended', 'not_suspended']),
  serviceDetails: z.object({ plan: z.string().nullish(), region: z.string().nullish() }).nullish(),
});

const metricSchema = z.array(
  z.object({
    labels: z.array(z.object({ field: z.string(), value: z.string() })),
    values: z.array(z.object({ timestamp: timestampSchema, value: z.number().nullable() })),
    unit: z.string(),
  }),
);

const deploysSchema = z.array(
  z.object({
    deploy: z.object({
      id: z.string(),
      status: z.string(),
      trigger: z.string().nullish(),
      commit: z.object({ message: z.string().nullish() }).nullish(),
      createdAt: timestampSchema,
      startedAt: optionalTimestampSchema,
      finishedAt: optionalTimestampSchema,
    }),
  }),
);

const eventsSchema = z.array(
  z.object({
    event: z.object({
      id: z.string(),
      timestamp: timestampSchema,
      type: z.string(),
      details: z.unknown(),
    }),
  }),
);

const exitSchema = z.object({ nonZeroExit: z.number().int() });
const outOfMemorySchema = z.object({ oomKilled: z.object({ memoryLimit: z.string() }) });

function capped(text: string): string {
  return text.length > TEXT_LIMIT ? `${text.slice(0, TEXT_LIMIT - 1)}…` : text;
}

/** Render doesn't document the shape of `reason`, so anything unrecognized gives no detail. */
function failureDetail(details: unknown): string | null {
  const reason = (details as { reason?: unknown } | null | undefined)?.reason;
  if (typeof reason === 'string') return capped(reason);

  const exit = exitSchema.safeParse(reason);
  if (exit.success) return `Exit status ${exit.data.nonZeroExit}`;

  const outOfMemory = outOfMemorySchema.safeParse(reason);
  if (outOfMemory.success) return `Out of memory (limit ${outOfMemory.data.oomKilled.memoryLimit})`;
  return null;
}

function commitLine(message: string | null | undefined): string | null {
  const line = message?.split('\n')[0].trim();
  return line ? capped(line) : null;
}

/** Label field names aren't documented, so they are matched loosely. */
function seriesLabel(name: RenderMetric, labels: { field: string; value: string }[]): string {
  const wanted = name === 'http-requests' ? 'status' : 'instance';
  const match = labels.find((label) => label.field.toLowerCase().includes(wanted));
  return (match ?? labels[0])?.value ?? 'All';
}

function failureOfStatus(status: number): RenderFailure {
  if (status === 401 || status === 403) return 'refused';
  if (status === 429) return 'rate_limited';
  return 'failed';
}

function isTimeout(error: unknown): boolean {
  const name = (error as { name?: unknown } | null)?.name;
  return name === 'TimeoutError' || name === 'AbortError';
}

/** The answer's body, undefined (which no schema accepts) when it isn't JSON. */
function parseJson(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}

export function createRenderClient(
  env: Record<string, string | undefined> = process.env,
  fetchFn: typeof fetch = fetch,
): RenderResult<RenderClient> {
  const apiKey = env.RENDER_API_KEY?.trim() ?? '';
  const serviceId = env.RENDER_SERVICE_ID?.trim() ?? '';
  const missing = [
    ...(apiKey ? [] : ['RENDER_API_KEY']),
    ...(serviceId ? [] : ['RENDER_SERVICE_ID']),
  ];
  if (missing.length > 0) return { ok: false, reason: 'not_connected', missing };

  const servicePath = `/services/${encodeURIComponent(serviceId)}`;

  async function get<S extends z.ZodTypeAny>(
    path: string,
    schema: S,
    query: Record<string, string> = {},
  ): Promise<RenderResult<z.infer<S>>> {
    const search = new URLSearchParams(query).toString();
    try {
      const response = await fetchFn(`${BASE_URL}${path}${search ? `?${search}` : ''}`, {
        method: 'GET',
        headers: { Accept: 'application/json', Authorization: `Bearer ${apiKey}` },
        cache: 'no-store',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) return { ok: false, reason: failureOfStatus(response.status) };

      const parsed = schema.safeParse(parseJson(await response.text()));
      return parsed.success
        ? { ok: true, data: parsed.data }
        : { ok: false, reason: 'unexpected_answer' };
    } catch (error) {
      return { ok: false, reason: isTimeout(error) ? 'timeout' : 'failed' };
    }
  }

  const client: RenderClient = {
    async service() {
      const result = await get(servicePath, serviceSchema);
      if (!result.ok) return result;

      const { name, suspended, serviceDetails } = result.data;
      return {
        ok: true,
        data: {
          name,
          suspended: suspended === 'suspended',
          plan: serviceDetails?.plan ?? null,
          region: serviceDetails?.region ?? null,
        },
      };
    },

    async metric(name, window) {
      const result = await get(`/metrics/${name}`, metricSchema, {
        resource: serviceId,
        startTime: window.start,
        endTime: window.end,
        resolutionSeconds: String(window.resolutionSeconds),
        ...(name === 'http-requests' ? { aggregateBy: 'statusCode' } : {}),
      });
      if (!result.ok) return result;

      return {
        ok: true,
        data: result.data.map((series) => ({
          label: seriesLabel(name, series.labels),
          unit: series.unit,
          points: series.values.map((point) => ({ at: point.timestamp, value: point.value })),
        })),
      };
    },

    async deploys() {
      const result = await get(`${servicePath}/deploys`, deploysSchema, {
        limit: String(DEPLOY_LIMIT),
      });
      if (!result.ok) return result;

      return {
        ok: true,
        data: result.data.map(({ deploy }) => ({
          id: deploy.id,
          status: deploy.status,
          trigger: deploy.trigger ?? null,
          commit: commitLine(deploy.commit?.message),
          at: deploy.finishedAt ?? deploy.startedAt ?? deploy.createdAt,
        })),
      };
    },

    async events(window) {
      const result = await get(`${servicePath}/events`, eventsSchema, {
        startTime: window.start,
        endTime: window.end,
        limit: String(EVENT_LIMIT),
      });
      if (!result.ok) return result;

      return {
        ok: true,
        data: {
          events: result.data.map(({ event }) => ({
            id: event.id,
            at: event.timestamp,
            type: event.type,
            label: EVENT_LABELS[event.type] ?? event.type,
            detail: failureDetail(event.details),
          })),
          truncated: result.data.length >= EVENT_LIMIT,
        },
      };
    },
  };

  return { ok: true, data: client };
}

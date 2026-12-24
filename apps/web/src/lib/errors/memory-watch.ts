import { getHeapStatistics } from 'node:v8';

/**
 * Watches the server's JavaScript heap and reports when it nears V8's limit.
 *
 * Why: Render has restarted the web server with exit status 134 (SIGABRT),
 * which is how Node ends when the heap passes its limit. The process dies
 * before anything can be written, so this records the warning while there is
 * still room, with enough context (uptime, sizes) to find the cause.
 */

export interface MemorySample {
  heapUsed: number;
  heapLimit: number;
  rss: number;
  uptimeSec: number;
}

/** Report once usage passes this share of the heap limit. */
export const HIGH_RATIO = 0.8;
/** Re-arm only after usage falls back under this share, so one climb gives one row. */
export const REARM_RATIO = 0.7;

const MB = 1024 * 1024;

export function readMemorySample(): MemorySample {
  const heap = getHeapStatistics();
  return {
    heapUsed: heap.used_heap_size,
    heapLimit: heap.heap_size_limit,
    rss: process.memoryUsage.rss(),
    uptimeSec: Math.round(process.uptime()),
  };
}

/** Pure step: decides whether this sample should be reported and the new armed state. */
export function evaluateSample(sample: MemorySample, armed: boolean): { report: boolean; armed: boolean } {
  const ratio = sample.heapLimit > 0 ? sample.heapUsed / sample.heapLimit : 0;
  if (armed && ratio >= HIGH_RATIO) return { report: true, armed: false };
  if (!armed && ratio < REARM_RATIO) return { report: false, armed: true };
  return { report: false, armed };
}

export function describeSample(sample: MemorySample): Record<string, number> {
  return {
    heapUsedMb: Math.round(sample.heapUsed / MB),
    heapLimitMb: Math.round(sample.heapLimit / MB),
    rssMb: Math.round(sample.rss / MB),
    uptimeSec: sample.uptimeSec,
  };
}

export type MemoryReporter = (details: Record<string, number>) => void;

/**
 * Samples every `intervalMs` and calls `report` when the heap crosses HIGH_RATIO.
 * The timer is unref'd so it never keeps the process alive. Returns a stop function.
 */
export function startMemoryWatch(
  report: MemoryReporter,
  intervalMs = 30_000,
  read: () => MemorySample = readMemorySample,
): () => void {
  let armed = true;
  const timer = setInterval(() => {
    try {
      const sample = read();
      const next = evaluateSample(sample, armed);
      armed = next.armed;
      if (next.report) report(describeSample(sample));
    } catch {
      // A failed sample must never affect the server.
    }
  }, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}

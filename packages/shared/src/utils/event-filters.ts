/**
 * Shared event filtering utilities for game_reset and pitch_reverted handling.
 * Used by both per-game stats and season-level stats aggregation.
 */

/** An event's position in the log, from a DB row or the camelCase domain shape. */
function sequenceOf(event: Record<string, unknown>): number {
  return Number(event.sequence_number ?? event.sequenceNumber);
}

/**
 * One game's events in the order the plays happened: by sequence number, with
 * a correction (`insertAfterSequence`, recorded at the end of the log) put
 * back where its play belongs. Stat reducers replay in this order, so a
 * corrected early out goes to whoever pitched and fielded then.
 */
export function inPlayOrder<T extends object>(events: readonly T[]): T[] {
  const sorted = [...events].sort(
    (a, b) => sequenceOf(a as Record<string, unknown>) - sequenceOf(b as Record<string, unknown>),
  );
  return applyInsertionOrder(sorted as unknown as Record<string, unknown>[]) as unknown as T[];
}

/**
 * Reorder events so that any event with `insertAfterSequence` in its payload
 * is positioned immediately after the event with that sequence number.
 */
export function applyInsertionOrder(events: Record<string, unknown>[]): Record<string, unknown>[] {
  const normal: Record<string, unknown>[] = [];
  const insertions: Record<string, unknown>[] = [];
  for (const e of events) {
    const p = (e.payload ?? {}) as Record<string, unknown>;
    if (typeof p.insertAfterSequence === 'number') {
      insertions.push(e);
    } else {
      normal.push(e);
    }
  }
  if (insertions.length === 0) return events;

  const result = [...normal];
  insertions.sort((a, b) => sequenceOf(a) - sequenceOf(b));
  for (const ins of insertions) {
    const targetSeq = ((ins.payload ?? {}) as Record<string, unknown>).insertAfterSequence as number;
    if (targetSeq <= 0) {
      result.splice(0, 0, ins);
      continue;
    }
    let insertIdx = result.length;
    for (let i = result.length - 1; i >= 0; i--) {
      const r = result[i];
      const rPayload = (r.payload ?? {}) as Record<string, unknown>;
      const rTarget = typeof rPayload.insertAfterSequence === 'number' ? rPayload.insertAfterSequence : sequenceOf(r);
      if (rTarget <= targetSeq) {
        insertIdx = i + 1;
        break;
      }
    }
    result.splice(insertIdx, 0, ins);
  }
  return result;
}

/**
 * Apply pitch_reverted events: each pitch_reverted trims the event list
 * back to sequence numbers <= revertToSequenceNumber.
 */
export function applyPitchReverted(events: Record<string, unknown>[]): Record<string, unknown>[] {
  const result: Record<string, unknown>[] = [];
  for (let i = 0; i < events.length; i++) {
    const event = events[i];
    const etype = event.event_type as string;
    if (etype === 'pitch_reverted') {
      const payload = (event.payload ?? {}) as Record<string, unknown>;
      const keepUntilSeq = payload.revertToSequenceNumber as number;
      // Filter the accumulated result (not the original array) so that
      // earlier reverts are respected — going back to the original would
      // restore events that a previous revert had already removed.
      result.splice(0, result.length, ...result.filter(
        (r) => (r.sequence_number as number) <= keepUntilSeq,
      ));
    } else if (etype === 'event_voided') {
      const payload = (event.payload ?? {}) as Record<string, unknown>;
      const voidedId = payload.voidedEventId as string | undefined;
      let idx = voidedId ? result.findIndex((e) => (e.id as string) === voidedId) : -1;
      // Fall back to the sequence number when the rows carry no id — mobile's
      // line-score rows omit id, so an id-only match would leave voided plays
      // in the line score and the mercy/run-cap advisories.
      if (idx === -1 && typeof payload.voidedSequenceNumber === 'number') {
        const voidedSeq = payload.voidedSequenceNumber;
        idx = result.findIndex((e) => (e.sequence_number as number) === voidedSeq);
      }
      if (idx !== -1) result.splice(idx, 1);
    } else {
      result.push(event);
    }
  }
  return applyInsertionOrder(result);
}

/**
 * Filter events per game: for each game, find the last game_reset and only
 * keep events after it, then apply pitch_reverted filtering.
 * Events must already be sorted by (game_id, sequence_number).
 */
export function filterResetAndReverted(events: Record<string, unknown>[]): Record<string, unknown>[] {
  const byGame = new Map<string, Record<string, unknown>[]>();
  for (const e of events) {
    const gid = e.game_id as string;
    if (!byGame.has(gid)) byGame.set(gid, []);
    byGame.get(gid)!.push(e);
  }

  const result: Record<string, unknown>[] = [];
  for (const gameEvents of byGame.values()) {
    const lastResetIdx = gameEvents.map((e) => e.event_type).lastIndexOf('game_reset');
    const active = lastResetIdx === -1 ? gameEvents : gameEvents.slice(lastResetIdx + 1);
    result.push(...applyPitchReverted(active));
  }
  return result;
}

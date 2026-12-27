/**
 * The `messages` row for one written with no signal. The server stamps
 * `created_at` when it arrives, which is what other phones and the unread
 * counts look for; `composed_at` says when it was written, so a message that
 * waited hours sends no alert.
 */
export function offlineMessageRow(message: Record<string, unknown>, senderId: string) {
  return {
    id: message.remote_id as string,
    channel_id: message.channel_remote_id as string,
    sender_id: senderId,
    body: message.body as string,
    parent_id: message.parent_id as string | null | undefined,
    composed_at: isoTime(message.created_at),
  };
}

/** Null for a time that can't be read: it must never hold up the upload. */
function isoTime(value: unknown): string | null {
  const time = new Date(value as number);
  return typeof value !== 'number' || Number.isNaN(time.getTime()) ? null : time.toISOString();
}

/** Postgres insufficient_privilege: what an RLS WITH CHECK refusal returns. */
export const MESSAGE_REFUSED = '42501';

type PushError = { code?: string; message: string };

/**
 * Sends queued messages so that one the user may no longer post (they left the
 * channel, or it became read-only for them) doesn't block the rest. Postgres
 * refuses the whole insert when one row fails, which would fail every sync
 * from then on. The refused ones are named for the caller to keep unsent.
 */
export async function pushMessagesHoldingRefused<T extends { id: unknown }>(
  rows: readonly T[],
  push: (rows: T[]) => PromiseLike<{ error: PushError | null }>,
): Promise<{ refusedIds: string[]; error: PushError | null }> {
  const { error } = await push([...rows]);
  if (error?.code !== MESSAGE_REFUSED) return { refusedIds: [], error };

  const refusedIds: string[] = [];
  for (const row of rows) {
    const { error: rowError } = await push([row]);
    if (!rowError) continue;
    if (rowError.code !== MESSAGE_REFUSED) return { refusedIds, error: rowError };
    refusedIds.push(String(row.id));
  }
  return { refusedIds, error: null };
}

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

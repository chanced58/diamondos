import { fetchAllByParentIds, fetchAllPages, type BackfillClient } from './team-backfill';
import { describeSyncError } from './sync-error';

/**
 * Backfill for channels the user was added to after the device's checkpoint.
 *
 * Messages are pulled by when they were written, so being added to a channel
 * that already has some would bring the channel and none of its history. Each
 * pull compares the channels the server lists for the user with the ones on
 * the device, and reads the missing ones in full.
 *
 * Never throws: a failed read must not reject the pull, and with it the push of
 * queued events. A channel whose history could not be read is named in
 * `failedChannelIds` for the pull to leave out, so it is still missing, and
 * read again, next time.
 */

type Row = Record<string, unknown>;

export interface ChannelBackfill {
  channels: Row[];
  messages: Row[];
  failedChannelIds: string[];
}

export const EMPTY_CHANNEL_BACKFILL: ChannelBackfill = { channels: [], messages: [], failedChannelIds: [] };

export async function loadChannelBackfill(
  client: BackfillClient,
  { userId, localChannelIds, pulledChannelIds, skipChannelIds }: {
    userId: string;
    localChannelIds: readonly string[];
    /** The channels the timestamp pull returned. */
    pulledChannelIds: readonly string[];
    /** Channels a team backfill read in full this pull. */
    skipChannelIds: readonly string[];
  },
): Promise<ChannelBackfill> {
  const settled = new Set([...localChannelIds, ...skipChannelIds]);
  const missingFrom = (ids: readonly string[]) => ids.filter((id) => !settled.has(id));
  const select = '*, channel_members!inner(user_id, can_post)';
  try {
    const listed = await fetchAllPages('channel ids', () =>
      client.from('channels').select('id, channel_members!inner(user_id)').eq('channel_members.user_id', userId),
    );
    const missing = missingFrom(listed.map((row) => String(row.id)));
    if (missing.length === 0) return EMPTY_CHANNEL_BACKFILL;

    const [channels, messages] = await Promise.all([
      fetchAllByParentIds(client, {
        table: 'channels',
        select,
        parentColumn: 'id',
        parentIds: missing,
        refine: (query) => query.eq('channel_members.user_id', userId),
      }),
      fetchAllByParentIds(client, {
        table: 'messages',
        select: '*, user_profiles!sender_id(first_name, last_name)',
        parentColumn: 'channel_id',
        parentIds: missing,
      }),
    ]);
    return { channels, messages, failedChannelIds: [] };
  } catch (error) {
    console.warn('sync: channel backfill failed; retrying next cycle', describeSyncError(error));
    return { ...EMPTY_CHANNEL_BACKFILL, failedChannelIds: missingFrom(pulledChannelIds) };
  }
}

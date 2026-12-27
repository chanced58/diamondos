import { fetchAllByParentIds, type BackfillClient } from './team-backfill';
import { describeSyncError } from './sync-error';

/**
 * Backfill for channels the user was added to after the device's checkpoint.
 *
 * Messages are pulled by when they were written, so being added to a channel
 * that already has some would bring the channel and none of its history. Each
 * pull compares the channels the server lists for the user with the ones on
 * the device, and reads the missing ones in full. The ones the device holds and
 * the server doesn't list are channels the user is out of, named in
 * `goneChannelIds` to come off the device at once.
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
  goneChannelIds: string[];
}

/** PostgREST's row cap: a list this long may be cut short, so nothing is read as gone from it. */
const LIST_CAP = 1000;

export const EMPTY_CHANNEL_BACKFILL: ChannelBackfill = { channels: [], messages: [], failedChannelIds: [], goneChannelIds: [] };

export async function loadChannelBackfill(
  client: BackfillClient,
  { userId, localChannelIds, pulledChannelIds, skipChannelIds, listChannelIds }: {
    userId: string;
    localChannelIds: readonly string[];
    /** The channels the timestamp pull returned. */
    pulledChannelIds: readonly string[];
    /** Channels a team backfill read in full this pull. */
    skipChannelIds: readonly string[];
    /**
     * Every channel the user can read. Must fail, not answer empty, without a
     * signed-in session: an empty answer clears the device's channels.
     */
    listChannelIds: () => Promise<string[]>;
  },
): Promise<ChannelBackfill> {
  const settled = new Set([...localChannelIds, ...skipChannelIds]);
  const missingFrom = (ids: readonly string[]) => ids.filter((id) => !settled.has(id));
  const select = '*, channel_members!inner(user_id, can_post)';
  let goneChannelIds: string[] = [];
  try {
    const listed = await listChannelIds();
    const listedIds = new Set(listed);
    if (listed.length < LIST_CAP) goneChannelIds = localChannelIds.filter((id) => !listedIds.has(id));
    const missing = missingFrom(listed);
    if (missing.length === 0) return { ...EMPTY_CHANNEL_BACKFILL, goneChannelIds };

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
    return { channels, messages, failedChannelIds: [], goneChannelIds };
  } catch (error) {
    console.warn('sync: channel backfill failed; retrying next cycle', describeSyncError(error));
    return { ...EMPTY_CHANNEL_BACKFILL, failedChannelIds: missingFrom(pulledChannelIds), goneChannelIds };
  }
}

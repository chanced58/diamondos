import { Feature } from '@baseball/shared';
import { visibleChannels } from './channel-label';

/** A channel with unread messages, from `unread_channel_counts()`. */
export interface UnreadRow {
  channelId: string;
  teamId: string;
  channelType: string;
  unread: number;
}

export interface UnreadSummary {
  /** Unread announcements and direct messages across every team; topic channels only get a dot. */
  badge: number;
  /** Channels with anything unread. */
  channelIds: ReadonlySet<string>;
  /** Teams with such a channel. */
  teamIds: ReadonlySet<string>;
}

const MAX_BADGE = 99;

/** What the badges show, leaving out channels the team's plan hides from the list. */
export function summarizeUnread(
  rows: readonly UnreadRow[],
  memberships: readonly { teamId: string; features: readonly Feature[] }[],
): UnreadSummary {
  const shown = memberships.flatMap((team) =>
    visibleChannels(rows.filter((row) => row.teamId === team.teamId), {
      canTopics: team.features.includes(Feature.TOPIC_CHANNELS),
      canDms: team.features.includes(Feature.DIRECT_MESSAGES),
      canAnnouncements: team.features.includes(Feature.ANNOUNCEMENT_CHANNELS),
    }),
  );
  return {
    badge: shown.filter((row) => row.channelType !== 'topic').reduce((total, row) => total + row.unread, 0),
    channelIds: new Set(shown.map((row) => row.channelId)),
    teamIds: new Set(shown.map((row) => row.teamId)),
  };
}

/** The Messages tab's badge; undefined shows none. */
export function unreadBadge(count: number): number | string | undefined {
  if (count <= 0) return undefined;
  return count > MAX_BADGE ? `${MAX_BADGE}+` : count;
}

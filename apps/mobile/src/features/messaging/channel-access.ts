import { Feature } from '@baseball/shared';
import { isApiError } from '../../lib/api-client';
import { visibleChannels } from './channel-label';

/** Why an open channel thread can't be shown. */
export type ChannelUnavailableReason = 'denied' | 'plan';

export interface ChannelThreadAccessInput {
  /** The channel detail fetch's error, if it failed. */
  detailError: unknown;
  /** Whether the detail fetch answered (the server let the user in). */
  detailLoaded: boolean;
  /** The channel's type and team, from the device copy or the server's detail. */
  channelType: string | undefined;
  teamId: string | undefined;
  /** The user's team memberships, as RoleProvider publishes them. */
  memberships: readonly { teamId: string; tier: unknown; features: readonly Feature[] }[];
}

/**
 * Whether the thread screen must hide a channel, and why; null when it shows.
 *
 * - `denied`: the server definitively refused the channel's detail (not found
 *   or forbidden — deleted, left, or a channel the team's plan lacks, such as
 *   an announcement channel without team announcements). A cached copy on the
 *   device doesn't reopen it, and nothing can be posted there.
 * - `plan`: the device knows the channel's team plan (tier resolved) and it
 *   excludes the channel's type, as the channel list hides it
 *   (`visibleChannels`). A loaded detail wins over the device's copy of the
 *   plan, which may be older than an upgrade.
 *
 * Offline, a timeout or any other failure hides nothing, so channels the device
 * still knows are entitled stay readable and postable offline.
 */
export function channelUnavailableReason(input: ChannelThreadAccessInput): ChannelUnavailableReason | null {
  const { detailError } = input;
  if (isApiError(detailError) && (detailError.kind === 'not_found' || detailError.kind === 'forbidden')) {
    return 'denied';
  }
  if (input.detailLoaded || !input.channelType || !input.teamId) return null;

  const membership = input.memberships.find((m) => m.teamId === input.teamId);
  if (!membership || membership.tier == null) return null;

  const features = new Set(membership.features);
  const shown = visibleChannels([{ channelType: input.channelType }], {
    canTopics: features.has(Feature.TOPIC_CHANNELS),
    canDms: features.has(Feature.DIRECT_MESSAGES),
    canAnnouncements: features.has(Feature.ANNOUNCEMENT_CHANNELS),
  });
  return shown.length === 0 ? 'plan' : null;
}

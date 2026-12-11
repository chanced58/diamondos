import { Feature } from '@baseball/shared';
import { ApiError } from '../../../lib/api-client';
import { channelUnavailableReason, type ChannelThreadAccessInput } from '../channel-access';

const allChannels = [Feature.ANNOUNCEMENT_CHANNELS, Feature.TOPIC_CHANNELS, Feature.DIRECT_MESSAGES];

function input(overrides: Partial<ChannelThreadAccessInput> = {}): ChannelThreadAccessInput {
  return {
    detailError: null,
    detailLoaded: false,
    channelType: 'announcement',
    teamId: 'team-1',
    memberships: [{ teamId: 'team-1', tier: 'starter', features: allChannels }],
    ...overrides,
  };
}

describe('channelUnavailableReason', () => {
  it('should show a channel the known plan includes', () => {
    expect(channelUnavailableReason(input())).toBeNull();
  });

  it('should close the channel on a definitive denial, even with an earlier detail loaded', () => {
    expect(channelUnavailableReason(input({ detailError: new ApiError('not_found', 'x') }))).toBe('denied');
    expect(channelUnavailableReason(input({ detailError: new ApiError('forbidden', 'x'), detailLoaded: true }))).toBe('denied');
  });

  it('should not close the channel for offline, timeout or server failures', () => {
    for (const kind of ['offline', 'timeout', 'server', 'unauthenticated'] as const) {
      expect(channelUnavailableReason(input({ detailError: new ApiError(kind, 'x') }))).toBeNull();
    }
    expect(channelUnavailableReason(input({ detailError: new Error('boom') }))).toBeNull();
  });

  it('should close a channel type the known plan excludes', () => {
    const memberships = [{ teamId: 'team-1', tier: 'free', features: [] }];
    expect(channelUnavailableReason(input({ memberships }))).toBe('plan');
    expect(channelUnavailableReason(input({ memberships, channelType: 'topic' }))).toBe('plan');
    expect(channelUnavailableReason(input({ memberships, channelType: 'direct' }))).toBe('plan');
  });

  it('should leave the decision to the server when the plan is unknown or the team is not on the device', () => {
    expect(channelUnavailableReason(input({ memberships: [{ teamId: 'team-1', tier: null, features: [] }] }))).toBeNull();
    expect(channelUnavailableReason(input({ memberships: [] }))).toBeNull();
    expect(channelUnavailableReason(input({ channelType: undefined }))).toBeNull();
  });

  it("should trust a loaded detail over the device's plan", () => {
    const memberships = [{ teamId: 'team-1', tier: 'free', features: [] }];
    expect(channelUnavailableReason(input({ memberships, detailLoaded: true }))).toBeNull();
  });
});

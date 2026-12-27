import { Feature } from '@baseball/shared';
import { summarizeUnread, unreadBadge, type UnreadRow } from '../unread';

const ALL = [Feature.ANNOUNCEMENT_CHANNELS, Feature.TOPIC_CHANNELS, Feature.DIRECT_MESSAGES];
const row = (channelId: string, channelType: string, unread: number, teamId = 't1'): UnreadRow => ({ channelId, teamId, channelType, unread });

describe('summarizeUnread', () => {
  it('should count announcements and direct messages, and only dot topic channels', () => {
    const summary = summarizeUnread([row('a', 'announcement', 2), row('d', 'direct', 1), row('t', 'topic', 4)], [{ teamId: 't1', features: ALL }]);

    expect(summary.badge).toBe(3);
    expect([...summary.channelIds].sort()).toEqual(['a', 'd', 't']);
    expect([...summary.teamIds]).toEqual(['t1']);
  });

  it("should leave out channels the team's plan hides", () => {
    const summary = summarizeUnread(
      [row('a', 'announcement', 2), row('d', 'direct', 1, 't2')],
      [{ teamId: 't1', features: [] }, { teamId: 't2', features: ALL }],
    );

    expect(summary.badge).toBe(1);
    expect([...summary.channelIds]).toEqual(['d']);
    expect([...summary.teamIds]).toEqual(['t2']);
  });

  it('should leave out a team the app no longer lists', () => {
    expect(summarizeUnread([row('a', 'announcement', 2, 'gone')], [{ teamId: 't1', features: ALL }]).badge).toBe(0);
  });
});

describe('unreadBadge', () => {
  it('should show nothing at zero and stop at 99+', () => {
    expect(unreadBadge(0)).toBeUndefined();
    expect(unreadBadge(7)).toBe(7);
    expect(unreadBadge(99)).toBe(99);
    expect(unreadBadge(100)).toBe('99+');
  });
});

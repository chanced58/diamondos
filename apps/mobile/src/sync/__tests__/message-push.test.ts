import { offlineMessageRow } from '../message-push';

it('should say when an offline message was written, so an old one sends no alert', () => {
  expect(
    offlineMessageRow(
      { remote_id: 'm1', channel_remote_id: 'c1', body: 'Leaving in 10', parent_id: null, created_at: Date.UTC(2026, 11, 26, 18, 0) },
      'u1',
    ),
  ).toEqual({
    id: 'm1',
    channel_id: 'c1',
    sender_id: 'u1',
    body: 'Leaving in 10',
    parent_id: null,
    // Not created_at: other phones and the unread counts look for new messages by the server's time.
    composed_at: '2026-12-26T18:00:00.000Z',
  });
});

it('should still send a message whose time is missing or unreadable', () => {
  const message = { remote_id: 'm1', channel_remote_id: 'c1', body: 'Hi', parent_id: null };
  expect(offlineMessageRow(message, 'u1').composed_at).toBeNull();
  expect(offlineMessageRow({ ...message, created_at: Number.NaN }, 'u1').composed_at).toBeNull();
});

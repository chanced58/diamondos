/** @jest-environment jsdom */
import { act, renderHook } from '@testing-library/react';
import { useMarkRead } from '../use-mark-read';

const mockRpc = jest.fn(async (..._args: unknown[]) => ({ error: null }));
jest.mock('@/lib/supabase/client', () => ({ createBrowserClient: () => ({ rpc: (...args: unknown[]) => mockRpc(...args) }) }));

let visibility: DocumentVisibilityState;
beforeEach(() => {
  mockRpc.mockClear();
  visibility = 'visible';
  jest.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
});

it('should read up to the newest message shown, and on as more arrive', () => {
  const { rerender } = renderHook(({ id }) => useMarkRead('c1', id), { initialProps: { id: 'm50' } });
  rerender({ id: 'm51' });
  expect(mockRpc.mock.calls).toEqual([
    ['mark_channel_read', { p_channel_id: 'c1', p_message_id: 'm50' }],
    ['mark_channel_read', { p_channel_id: 'c1', p_message_id: 'm51' }],
  ]);
});

it('should wait until the page is looked at', () => {
  visibility = 'hidden';
  renderHook(() => useMarkRead('c1', 'm1'));
  expect(mockRpc).not.toHaveBeenCalled();

  visibility = 'visible';
  act(() => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(mockRpc).toHaveBeenCalledTimes(1);
});

it('should mark nothing in an empty channel', () => {
  renderHook(() => useMarkRead('c1', undefined));
  expect(mockRpc).not.toHaveBeenCalled();
});

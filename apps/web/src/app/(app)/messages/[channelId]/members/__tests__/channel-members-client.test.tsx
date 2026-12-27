/** @jest-environment jsdom */
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type { ChannelMembersResponse } from '@baseball/shared';
import { ChannelMembersClient } from '../ChannelMembersClient';

const mockAdd = jest.fn();
const mockRemove = jest.fn();
const mockUpdate = jest.fn();
jest.mock('../member-actions', () => ({
  addChannelMembersAction: (...args: unknown[]) => mockAdd(...args),
  removeChannelMemberAction: (...args: unknown[]) => mockRemove(...args),
  updateChannelAction: (...args: unknown[]) => mockUpdate(...args),
}));

const data: ChannelMembersResponse = {
  channelId: 'c1', teamId: 't1', channelType: 'topic', name: 'Pitchers', description: 'Arms', membership: 'chosen',
  members: [
    { userId: 'hc', firstName: 'Dana', lastName: 'Reyes', role: 'head_coach', isPlatformAdmin: false, canRemove: false },
    { userId: 'pa', firstName: 'Pat', lastName: 'Admin', role: null, isPlatformAdmin: true, canRemove: false },
    { userId: 'kid', firstName: 'Alex', lastName: 'Kim', role: 'player', isPlatformAdmin: false, canRemove: true },
  ],
  candidates: [
    { userId: 'a', firstName: 'Jo', lastName: 'Abel', role: 'parent' },
    { userId: 'b', firstName: 'Bo', lastName: 'Bell', role: 'player' },
  ],
};
const press = (name: string | RegExp) => act(async () => { fireEvent.click(screen.getByRole('button', { name })); });
let confirm: jest.SpyInstance;

beforeEach(() => {
  jest.clearAllMocks();
  for (const action of [mockAdd, mockRemove, mockUpdate]) action.mockResolvedValue(null);
  confirm = jest.spyOn(window, 'confirm').mockReturnValue(true);
});

it('should offer Remove only for people who can be removed', () => {
  render(<ChannelMembersClient data={data} />);
  expect(screen.getAllByRole('button', { name: /^Remove/ })).toHaveLength(1);
  expect(within(screen.getByText('Dana Reyes').closest('li')!).getByText('Always included')).toBeTruthy();
  expect(within(screen.getByText('Pat Admin').closest('li')!).getByText('Platform admin')).toBeTruthy();
});

it('should ask before removing someone', async () => {
  render(<ChannelMembersClient data={data} />);
  confirm.mockReturnValue(false);
  await press('Remove Alex Kim');
  expect(mockRemove).not.toHaveBeenCalled();

  confirm.mockReturnValue(true);
  await press('Remove Alex Kim');
  expect(confirm).toHaveBeenLastCalledWith("Remove Alex Kim from Pitchers? They won't be able to read or post here.");
  expect(mockRemove.mock.calls).toEqual([['c1', 'kid']]);
});

it('should add everyone ticked, saying they can read earlier messages', async () => {
  render(<ChannelMembersClient data={data} />);
  await press('Add people');
  expect(screen.getByText("They'll be able to read this channel's earlier messages.")).toBeTruthy();
  fireEvent.click(screen.getByLabelText(/Jo Abel/));
  fireEvent.click(screen.getByLabelText(/Bo Bell/));
  await press('Add 2 people');
  expect(mockAdd).toHaveBeenCalledWith('c1', ['a', 'b']);
});

it('should send only what was edited', async () => {
  render(<ChannelMembersClient data={data} />);
  await press('Edit channel');
  fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Bullpen' } });
  await press('Save');
  expect(confirm).not.toHaveBeenCalled();
  expect(mockUpdate).toHaveBeenCalledWith('c1', { description: 'Bullpen' });
});

it('should ask before opening the channel to the whole team', async () => {
  render(<ChannelMembersClient data={data} />);
  await press('Edit channel');
  fireEvent.click(screen.getByLabelText(/Whole team/));
  confirm.mockReturnValue(false);
  await press('Save');
  expect(mockUpdate).not.toHaveBeenCalled();
  confirm.mockReturnValue(true);
  await press('Save');
  expect(mockUpdate).toHaveBeenCalledWith('c1', { membership: 'everyone' });
});

it('should keep the panel open while a change is being saved', async () => {
  let finish: (value: null) => void = () => {};
  mockRemove.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
  render(<ChannelMembersClient data={data} />);
  await press('Remove Alex Kim');
  expect((screen.getByRole('button', { name: 'Edit channel' }) as HTMLButtonElement).disabled).toBe(true);
  await act(async () => { finish(null); });
  expect((screen.getByRole('button', { name: 'Edit channel' }) as HTMLButtonElement).disabled).toBe(false);
});

it('should show why a change was refused', async () => {
  mockRemove.mockResolvedValue('Channel not found.');
  render(<ChannelMembersClient data={data} />);
  await press('Remove Alex Kim');
  expect(screen.getByRole('alert').textContent).toBe('Channel not found.');
});

import { TERMS_URL, TERMS_VERSION } from '@baseball/shared/src/terms';
import { fakeDb, type FakeResult } from '../../__tests__/fake-db';
import { reminderPage, sendReminder } from '../terms-reminders';

const mockSend = jest.fn();
jest.mock('resend', () => ({ Resend: jest.fn(() => ({ emails: { send: mockSend } })) }));

const user = {
  id: '15ee07fe-0b38-4c66-88cc-1a85b6438a61',
  email: 'signed-in@example.test',
  email_confirmed_at: '2026-12-01',
  last_sign_in_at: '2026-12-29',
};
const selected = { id: user.id, email: user.email, version: TERMS_VERSION };
const original = process.env;

function setup(receipt: FakeResult = { data: null }) {
  const { db, calls } = fakeDb({ 'terms_acceptances.select': receipt });
  const listUsers = jest.fn();
  const getUserById = jest.fn().mockResolvedValue({ data: { user } });
  Object.assign(db, { auth: { admin: { listUsers, getUserById } } });
  return { db, calls, getUserById, listUsers };
}

beforeEach(() => {
  jest.clearAllMocks();
  process.env = { ...original, RESEND_API_KEY: 'test' };
  mockSend.mockResolvedValue({ data: { id: 'queued' } });
});
afterEach(() => { process.env = original; jest.restoreAllMocks(); });

it('only lists confirmed previous sign-ins without the current agreement', async () => {
  const { db, listUsers, calls } = setup({ data: [{ user_id: 'accepted' }] });
  listUsers.mockResolvedValue({ data: {
    total: 60,
    users: [user, { ...user, id: 'accepted' }, { ...user, email_confirmed_at: null },
      { ...user, last_sign_in_at: null }, { ...user, banned_until: '2099-05-01' },
      { ...user, is_anonymous: true }, { ...user, deleted_at: '2026-11-20' }],
  } });
  expect(await reminderPage(db, 2)).toEqual({
    recipients: [{ id: user.id, email: user.email }], accepted: 1, ineligible: 5, hasNext: true,
  });
  expect(listUsers).toHaveBeenCalledWith({ page: 2, perPage: 25 });
  expect(calls[0].filters).toEqual({ user_id: [user.id, 'accepted'], version: TERMS_VERSION });
  expect(mockSend).not.toHaveBeenCalled();
});

it('rechecks acceptance and sends one fixed, repeat-safe email to the verified address', async () => {
  const { db, calls } = setup();
  expect(await sendReminder(db, { ...selected, url: 'https://example.test', bcc: 'other@example.test' })).toBe('queued');
  expect(calls[0].filters).toEqual({ user_id: user.id, version: TERMS_VERSION });
  const [message, options] = mockSend.mock.calls[0];
  expect(message.to).toBe(user.email);
  expect(message.text).toContain(TERMS_URL);
  expect(message.text).not.toContain('example.test');
  expect(message.bcc).toBeUndefined();
  expect(options.idempotencyKey).toBe(`terms/${TERMS_VERSION}/${user.id}`);
});

it('skips a person who accepted after the admin opened the list', async () => {
  const { db } = setup({ data: { version: TERMS_VERSION } });
  expect(await sendReminder(db, selected)).toBe('accepted');
  expect(mockSend).not.toHaveBeenCalled();
});

it.each([{ email: 'other@example.test' }, { id: 'bad' }, { version: 'past' }])('refuses stale or forged selection %j', async (change) => {
  expect(await sendReminder(setup().db, { ...selected, ...change })).toBe('changed');
  expect(mockSend).not.toHaveBeenCalled();
});

it('refuses to guess when the receipt lookup fails or delivery is unavailable', async () => {
  const { db } = setup({ error: new Error('failed') });
  await expect(sendReminder(db, selected)).rejects.toThrow('failed');
  delete process.env.RESEND_API_KEY;
  expect(await sendReminder(db, selected)).toBe('unavailable');
  expect(mockSend).not.toHaveBeenCalled();
});

it('reports a provider failure without claiming delivery', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  mockSend.mockResolvedValue({ error: { name: 'rate_limit_exceeded' } });
  expect(await sendReminder(setup().db, selected)).toBe('failed');
});

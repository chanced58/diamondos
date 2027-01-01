import { emailTermsReminder } from '../actions';

const mockAdmin = jest.fn();
const mockAccepted = jest.fn();
const mockSend = jest.fn();
jest.mock('../../require-platform-admin', () => ({ requirePlatformAdmin: () => mockAdmin() }));
jest.mock('@baseball/database/src/terms', () => ({ hasAcceptedTerms: () => mockAccepted() }));
jest.mock('@/lib/services/platform-admin/terms-reminders', () => ({ sendReminder: () => mockSend() }));

it('checks platform privileges and admin terms on every server action', async () => {
  mockAdmin.mockResolvedValueOnce({ error: 'forbidden' });
  mockAdmin.mockResolvedValue({ user: { id: 'admin' }, supabase: {} });
  mockAccepted.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  mockSend.mockResolvedValue('queued');
  expect(await emailTermsReminder({})).toBe('unavailable');
  expect(await emailTermsReminder({})).toBe('unavailable');
  expect(mockSend).not.toHaveBeenCalled();
  expect(await emailTermsReminder({})).toBe('queued');
  expect(mockAdmin).toHaveBeenCalledTimes(3);
});

import { NextRequest } from 'next/server';
import { POST } from '../route';

const mockSend = jest.fn().mockResolvedValue({ error: null });
jest.mock('resend', () => ({ Resend: jest.fn().mockImplementation(() => ({ emails: { send: mockSend } })) }));
jest.mock('@supabase/supabase-js', () => ({
  createClient: () => ({ from: () => ({ insert: () => Promise.resolve({ error: null }) }) }),
}));

const savedEnv = process.env;

beforeEach(() => {
  mockSend.mockClear();
  process.env = {
    ...savedEnv,
    NEXT_PUBLIC_SUPABASE_URL: 'https://db.example.com',
    SUPABASE_SERVICE_ROLE_KEY: 'test',
    RESEND_API_KEY: 'test',
  };
});

afterEach(() => {
  process.env = savedEnv;
});

it('sends lead notifications from InningLink to the new sales address', async () => {
  const response = await POST(new NextRequest('https://www.inninglink.com/api/leads', {
    method: 'POST',
    body: JSON.stringify({ name: 'Coach', email: 'coach@example.org', organization: 'Baseball Club', state: 'TX' }),
  }));
  expect(response.status).toBe(200);
  expect(mockSend).toHaveBeenCalledWith(expect.objectContaining({
    from: 'InningLink <noreply@inninglink.com>',
    to: 'sales@inninglink.com',
    replyTo: 'coach@example.org',
  }));
});

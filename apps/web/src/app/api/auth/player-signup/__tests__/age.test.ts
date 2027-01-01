import { NextRequest } from 'next/server';
import { POST } from '../route';
import { createClient } from '@/lib/supabase/stateless-client';

jest.mock('@/lib/supabase/stateless-client', () => ({ createClient: jest.fn() }));

it.each([undefined, null, 'under13', true, 'other'])('rejects %p before creating a client or contacting a player', async (ageGroup) => {
  const result = await POST(new NextRequest('https://example.test/api/auth/player-signup', {
    method: 'POST',
    body: JSON.stringify({ ageGroup, email: 'player@example.test', firstName: 'A', lastName: 'B', handle: 'example' }),
  }));
  expect(result.status).toBe(400);
  expect((await result.json()).error).toContain('13');
  expect(createClient).not.toHaveBeenCalled();
});

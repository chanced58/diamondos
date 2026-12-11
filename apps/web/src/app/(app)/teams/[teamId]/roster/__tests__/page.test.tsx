/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';
import { fakeDb } from '@/lib/services/__tests__/fake-db';
import RosterPage from '../page';

const TEAM = '11111111-1111-4111-8111-111111111111';

jest.mock('next/navigation', () => ({ notFound: () => { throw new Error('not found'); } }));
jest.mock('@/lib/supabase/server', () => ({
  createServerClient: () => ({ auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) } }),
}));
const mockFake = { current: fakeDb() };
jest.mock('@supabase/supabase-js', () => ({ createClient: () => mockFake.current.db }));
const mockAccess = jest.fn();
jest.mock('@/lib/roster-access', () => ({
  getRosterAccess: (...args: unknown[]) => mockAccess(...args),
  seesEveryPlayer: () => true,
}));
jest.mock('@/lib/user-access', () => ({ getUserAccess: async () => ({ isCoach: false, isPlatformAdmin: false }) }));
jest.mock('@/lib/features/effective-features', () => ({ getTeamFeatures: async () => new Set() }));
jest.mock('../RosterRowActions', () => ({ RosterRowActions: () => null }));
jest.mock('../StaffSection', () => ({ StaffSection: () => null }));
jest.mock('../ParentSection', () => ({ ParentSection: () => null }));
jest.mock('../DisabledPlayersSection', () => ({ DisabledPlayersSection: () => null }));

it.each([[true], [false]])('should show "Add several players" when the viewer manages the roster: %s', async (canManage) => {
  mockFake.current = fakeDb();
  mockAccess.mockResolvedValue({ canView: true, canManage, role: null });
  render((await RosterPage({ params: { teamId: TEAM } }))!);
  const link = screen.queryByRole('link', { name: /Add several players/ });
  expect(link?.getAttribute('href') ?? null).toBe(canManage ? `/teams/${TEAM}/roster/add` : null);
});

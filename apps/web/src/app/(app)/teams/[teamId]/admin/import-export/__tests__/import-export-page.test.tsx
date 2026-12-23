import { renderToStaticMarkup } from 'react-dom/server';
import { Feature } from '@baseball/shared';
import { fakeDb } from '@/lib/services/__tests__/fake-db';
import ImportExportPage from '../page';

const mockTeamFeatures = jest.fn();
const mockAccess = jest.fn();
const mockNotFound = jest.fn(() => { throw new Error('NOT_FOUND'); });
jest.mock('next/navigation', () => ({ notFound: () => mockNotFound(), redirect: jest.fn() }));
jest.mock('@/lib/features/effective-features', () => ({ getTeamFeatures: () => mockTeamFeatures() }));
jest.mock('@/lib/user-access', () => ({ getUserAccess: () => mockAccess() }));
jest.mock('@/lib/supabase/server', () => ({
  createServerClient: () => ({ auth: { getUser: async () => ({ data: { user: { id: 'coach' } } }) } }),
}));
jest.mock('@supabase/supabase-js', () => ({
  createClient: () => fakeDb({ 'teams.select': { data: { name: 'Huskies' } } }).db,
}));

const render = async () => renderToStaticMarkup((await ImportExportPage({ params: { teamId: 't1' } }))!);

describe('Import & Export page', () => {
  beforeEach(() => mockAccess.mockResolvedValue({ isCoach: true, isPlatformAdmin: false, role: 'head_coach' }));

  it('should link both tools when the plan includes the MaxPreps export', async () => {
    mockTeamFeatures.mockResolvedValue(new Set([Feature.MAXPREPS_EXPORT]));
    const page = await render();
    expect(page).toContain('href="/teams/t1/import/gamechanger"');
    expect(page).toContain('href="/teams/t1/export/maxpreps"');
  });

  it('should hide MaxPreps when the plan does not include it', async () => {
    mockTeamFeatures.mockResolvedValue(new Set());
    const page = await render();
    expect(page).toContain('GameChanger');
    expect(page).not.toContain('MaxPreps');
  });

  it('should be not found for someone who does not coach the team', async () => {
    mockAccess.mockResolvedValue({ isCoach: false, isPlatformAdmin: false, role: 'parent' });
    await expect(render()).rejects.toThrow('NOT_FOUND');
  });
});

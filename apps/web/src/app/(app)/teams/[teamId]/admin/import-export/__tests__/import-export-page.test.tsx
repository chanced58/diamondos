import { renderToStaticMarkup } from 'react-dom/server';
import { Feature } from '@baseball/shared';
import { fakeDb } from '@/lib/services/__tests__/fake-db';
import ImportExportPage from '../page';

const TEAM_ID = '44444444-4444-4444-8444-444444444444';
const mockTeam = jest.fn();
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
  createClient: () => fakeDb({ 'teams.select': () => mockTeam() }).db,
}));

const render = async (teamId = TEAM_ID) => renderToStaticMarkup((await ImportExportPage({ params: { teamId } }))!);

describe('Import & Export page', () => {
  beforeEach(() => {
    mockAccess.mockResolvedValue({ isCoach: true, isPlatformAdmin: false, role: 'head_coach' });
    mockTeam.mockReturnValue({ data: { name: 'Huskies' } });
    mockTeamFeatures.mockResolvedValue(new Set());
  });

  it('should link both tools when the plan includes the MaxPreps export', async () => {
    mockTeamFeatures.mockResolvedValue(new Set([Feature.MAXPREPS_EXPORT]));
    const page = await render();
    expect(page).toContain(`href="/teams/${TEAM_ID}/import/gamechanger"`);
    expect(page).toContain(`href="/teams/${TEAM_ID}/export/maxpreps"`);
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

  it('should be not found when the team no longer exists, for a platform admin too', async () => {
    mockAccess.mockResolvedValue({ isCoach: true, isPlatformAdmin: true, role: null });
    mockTeam.mockReturnValue({ data: null });
    await expect(render()).rejects.toThrow('NOT_FOUND');
  });

  it('should be not found for a malformed team id', async () => {
    await expect(render('nope')).rejects.toThrow('NOT_FOUND');
  });

  it('should report a failed team read and leave it to the error page', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockTeam.mockReturnValue({ data: null, error: { message: 'down' } });
    await expect(render()).rejects.toThrow('Unable to load this team');
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});

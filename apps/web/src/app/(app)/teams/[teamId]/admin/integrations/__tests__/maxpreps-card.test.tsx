import { renderToStaticMarkup } from 'react-dom/server';
import { Feature } from '@baseball/shared';
import { fakeDb } from '@/lib/services/__tests__/fake-db';
import IntegrationsPage from '../page';

const mockTeamFeatures = jest.fn();
jest.mock('@/lib/features/effective-features', () => ({ getTeamFeatures: () => mockTeamFeatures() }));
jest.mock('@/lib/user-access', () => ({ getUserAccess: async () => ({ isCoach: true, isPlatformAdmin: false, role: 'head_coach' }) }));
jest.mock('@/lib/supabase/server', () => ({
  createServerClient: () => ({ auth: { getUser: async () => ({ data: { user: { id: 'coach' } } }) } }),
}));
jest.mock('@supabase/supabase-js', () => ({
  createClient: () => fakeDb({ 'teams.select': { data: { name: 'Huskies' } }, 'player_external_ids.select': { data: [] } }).db,
}));
jest.mock('@/lib/ics-token', () => ({ buildIcsFeedUrl: async () => 'https://example.com/feed' }));
jest.mock('@/components/integrations/IcsFeedCard', () => ({ IcsFeedCard: () => null }));

const render = async () => renderToStaticMarkup((await IntegrationsPage({ params: { teamId: 't1' } }))!);

describe('Integrations: the MaxPreps card', () => {
  it('should link to the export when the plan includes it', async () => {
    mockTeamFeatures.mockResolvedValue(new Set([Feature.MAXPREPS_EXPORT]));
    expect(await render()).toContain('href="/teams/t1/export/maxpreps"');
  });

  it('should be hidden when the plan does not', async () => {
    mockTeamFeatures.mockResolvedValue(new Set());
    const page = await render();
    expect(page).toContain('GameChanger');
    expect(page).not.toContain('MaxPreps');
  });
});

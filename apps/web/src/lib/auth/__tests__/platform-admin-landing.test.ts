import { platformAdminLanding } from '../platform-admin-landing';

describe('platformAdminLanding', () => {
  it('sends a platform admin with no entered team to /admin', () => {
    expect(platformAdminLanding({ isPlatformAdmin: true, activeTeamId: null })).toBe('/admin');
    expect(platformAdminLanding({ isPlatformAdmin: true, activeTeamId: '' })).toBe('/admin');
  });
  it('leaves a platform admin who entered a team on the dashboard', () => {
    expect(platformAdminLanding({ isPlatformAdmin: true, activeTeamId: 'team-1' })).toBeNull();
  });
  it('never redirects anyone else', () => {
    expect(platformAdminLanding({ isPlatformAdmin: false, activeTeamId: null })).toBeNull();
  });
});

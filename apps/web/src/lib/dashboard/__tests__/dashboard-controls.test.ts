import { dashboardControls } from '../dashboard-controls';

describe('dashboardControls', () => {
  it('should give coaches scoring, lineups and scheduling', () => {
    for (const role of ['head_coach', 'assistant_coach', 'athletic_director']) {
      expect(dashboardControls({ isCoach: true, role })).toEqual({ canScore: true, canSchedule: true });
    }
  });

  it('should give a platform admin who entered the team the coach controls', () => {
    expect(dashboardControls({ isCoach: true, role: null })).toEqual({ canScore: true, canSchedule: true });
  });

  it('should let a scorekeeper score but not schedule', () => {
    expect(dashboardControls({ isCoach: false, role: 'scorekeeper' })).toEqual({
      canScore: true,
      canSchedule: false,
    });
  });

  it('should give players, parents and staff no game controls', () => {
    for (const role of ['player', 'parent', 'staff']) {
      expect(dashboardControls({ isCoach: false, role })).toEqual({ canScore: false, canSchedule: false });
    }
  });

  it('should give no controls when the viewer is unknown', () => {
    expect(dashboardControls(null)).toEqual({ canScore: false, canSchedule: false });
  });
});

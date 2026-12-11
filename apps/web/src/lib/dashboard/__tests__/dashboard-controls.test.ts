import { dashboardControls, type DashboardControlsInput } from '../dashboard-controls';

function controls(overrides: Partial<DashboardControlsInput>) {
  return dashboardControls({
    activeTeamViewer: null,
    nextGameViewer: null,
    leagueScorerOfNextGame: false,
    ...overrides,
  });
}

describe('dashboardControls', () => {
  it('should give coaches of the game\'s team scoring, lineups and scheduling', () => {
    for (const role of ['head_coach', 'assistant_coach', 'athletic_director']) {
      const viewer = { isCoach: true, role };
      expect(controls({ activeTeamViewer: viewer, nextGameViewer: viewer })).toEqual({
        canStartScoring: true,
        canSetLineup: true,
        canSchedule: true,
      });
    }
  });

  it('should let a scorekeeper score and set the lineup but not schedule', () => {
    const viewer = { isCoach: false, role: 'scorekeeper' };
    expect(controls({ activeTeamViewer: viewer, nextGameViewer: viewer })).toEqual({
      canStartScoring: true,
      canSetLineup: true,
      canSchedule: false,
    });
  });

  it('should not offer a platform admin with no seat the lineup, which would send them back', () => {
    const viewer = { isCoach: true, role: null };
    expect(controls({ activeTeamViewer: viewer, nextGameViewer: viewer })).toEqual({
      canStartScoring: true,
      canSetLineup: false,
      canSchedule: true,
    });
  });

  it('should give players, parents and staff no game controls', () => {
    for (const role of ['player', 'parent', 'staff']) {
      const viewer = { isCoach: false, role };
      expect(controls({ activeTeamViewer: viewer, nextGameViewer: viewer })).toEqual({
        canStartScoring: false,
        canSetLineup: false,
        canSchedule: false,
      });
    }
  });

  it('should give a coach of the active team no scoring controls for another team\'s next game', () => {
    expect(controls({ activeTeamViewer: { isCoach: true, role: 'head_coach' }, nextGameViewer: null })).toEqual({
      canStartScoring: false,
      canSetLineup: false,
      canSchedule: true,
    });
  });

  it('should follow the next game\'s team, not the active team', () => {
    expect(
      controls({
        activeTeamViewer: { isCoach: false, role: 'player' },
        nextGameViewer: { isCoach: false, role: 'scorekeeper' },
      }),
    ).toEqual({ canStartScoring: true, canSetLineup: true, canSchedule: false });
  });

  it('should let league staff set the lineup of a league game\'s home row', () => {
    expect(controls({ nextGameViewer: null, leagueScorerOfNextGame: true })).toEqual({
      canStartScoring: false,
      canSetLineup: true,
      canSchedule: false,
    });
  });

  it('should give no controls when the viewer is unknown', () => {
    expect(controls({})).toEqual({ canStartScoring: false, canSetLineup: false, canSchedule: false });
  });
});

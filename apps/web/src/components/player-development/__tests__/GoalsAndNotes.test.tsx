/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';
import type { PlayerDevelopment } from '@baseball/shared';
import { GoalsAndNotes } from '../GoalsAndNotes';

jest.mock('@/app/(app)/teams/[teamId]/roster/[playerId]/development-actions', () => ({
  loadDevelopmentAction: jest.fn(),
  createSeasonGoalAction: jest.fn(),
  updateSeasonGoalAction: jest.fn(),
  deleteSeasonGoalAction: jest.fn(),
  moveSeasonGoalAction: jest.fn(),
  listNotesAction: jest.fn(),
  createNoteAction: jest.fn(),
  updateNoteAction: jest.fn(),
  deleteNoteAction: jest.fn(),
  createPersonalGoalAction: jest.fn(),
  updatePersonalGoalAction: jest.fn(),
  deletePersonalGoalAction: jest.fn(),
  setPersonalGoalsHiddenAction: jest.fn(),
}));
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: jest.fn() }) }));

const TEAM_ID = '11111111-1111-4111-8111-111111111111';
const PLAYER_ID = '22222222-2222-4222-8222-222222222222';
const SEASON_ID = '33333333-3333-4333-8333-333333333333';

function development(overrides: Partial<PlayerDevelopment> = {}): PlayerDevelopment {
  return {
    player: { id: PLAYER_ID, firstName: 'Marcus', lastName: 'Lee', userId: '44444444-4444-4444-8444-444444444444' },
    seasons: [{ id: SEASON_ID, name: 'Spring 2027', isActive: true }],
    seasonId: SEASON_ID,
    seasonGoals: [],
    personalGoals: { state: 'shown', goals: [], canAdd: true, canHide: false, hidden: false },
    sharedNotes: { notes: [], nextCursor: null },
    can: { addSeasonGoal: true, addSharedNote: true, isCoach: false },
    ...overrides,
  };
}

const setup = (initial: PlayerDevelopment) =>
  render(<GoalsAndNotes initial={initial} teamId={TEAM_ID} playerId={PLAYER_ID} />);

describe('GoalsAndNotes', () => {
  it('hides the coach notes card when the load has no coach notes', () => {
    setup(development());
    expect(screen.queryByText(/only coaches see this/)).toBeNull();
  });

  it('shows the coach notes card with its label for coaches', () => {
    setup(development({ coachNotes: { notes: [], nextCursor: null }, can: { addSeasonGoal: true, addSharedNote: true, isCoach: true } }));
    expect(screen.getByText('Coach notes · only coaches see this')).toBeTruthy();
  });

  it('omits Add goal when the viewer can not add season goals', () => {
    setup(development({ can: { addSeasonGoal: false, addSharedNote: true, isCoach: false } }));
    expect(screen.queryByRole('button', { name: /Add season goal/ })).toBeNull();
  });

  it('offers Add goal when the viewer can add season goals', () => {
    setup(development());
    expect(screen.getByRole('button', { name: /Add season goal/ })).toBeTruthy();
  });

  it('says season goals need a season, with a Seasons link for coaches', () => {
    setup(development({
      seasons: [], seasonId: null,
      coachNotes: { notes: [], nextCursor: null },
      can: { addSeasonGoal: false, addSharedNote: true, isCoach: true },
    }));
    expect(screen.getByText('Season goals need a season.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Set up seasons' }).getAttribute('href')).toBe(`/teams/${TEAM_ID}/admin/seasons`);
  });

  it('gives no Seasons link to non-coaches', () => {
    setup(development({ seasons: [], seasonId: null, can: { addSeasonGoal: false, addSharedNote: true, isCoach: false } }));
    expect(screen.getByText('Season goals need a season.')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Set up seasons' })).toBeNull();
  });

  it('shows the invitation message for a player without a login', () => {
    setup(development({
      player: { id: PLAYER_ID, firstName: 'Marcus', lastName: 'Lee', userId: null },
      personalGoals: { state: 'no_login', goals: [], canAdd: false, canHide: false, hidden: false },
    }));
    expect(screen.getByText('Personal goals appear once Marcus accepts their invitation.')).toBeTruthy();
  });

  it('shows a stat goal as current → target', () => {
    setup(development({
      seasonGoals: [{
        id: '55555555-5555-4555-8555-555555555555', title: 'Get on base', details: null, category: 'hitting',
        metric: 'obp', targetValue: 0.4, status: 'active', createdByRole: 'coach', createdByName: 'Coach Alvarez',
        updatedAt: '2026-11-18T10:00:00.000Z',
        progress: { current: 0.392, target: 0.4, fraction: 0.98, met: false },
        canEdit: true, canDelete: true,
      }],
    }));
    expect(screen.getByText('.392 → .400')).toBeTruthy();
  });

  it('shows no progress line for a goal without progress', () => {
    setup(development({
      seasonGoals: [{
        id: '55555555-5555-4555-8555-555555555555', title: 'Clean DP feeds', details: null, category: 'fielding_catching',
        metric: null, targetValue: null, status: 'active', createdByRole: 'player', createdByName: 'Marcus',
        updatedAt: '2026-11-18T10:00:00.000Z', progress: null, canEdit: true, canDelete: true,
      }],
    }));
    expect(screen.getByText('Clean DP feeds', { selector: 'p' })).toBeTruthy();
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('renders a note date in a <time> element carrying the ISO timestamp', () => {
    const createdAt = '2026-11-18T23:59:30.000Z';
    setup(development({
      sharedNotes: {
        notes: [{
          id: '66666666-6666-4666-8666-666666666666', section: 'shared', body: 'Nice work', authorName: 'Coach Alvarez',
          authorRole: 'coach', seasonGoalId: null, personalGoalId: null, createdAt, updatedAt: createdAt,
          canEdit: false, canDelete: false,
        }],
        nextCursor: null,
      },
    }));
    const time = document.querySelector('time');
    expect(time?.getAttribute('datetime')).toBe(createdAt);
  });
});

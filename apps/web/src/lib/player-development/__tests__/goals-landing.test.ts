import { goalsLanding, type GoalsChoice } from '../goals-landing';

const choice = (playerId: string, firstName: string, lastName: string): GoalsChoice => ({
  playerId,
  firstName,
  lastName,
  jerseyNumber: null,
  position: null,
});

describe('goalsLanding', () => {
  it('should show an empty state when there is nobody to open', () => {
    expect(goalsLanding([], false)).toEqual({ kind: 'empty' });
    expect(goalsLanding([], true)).toEqual({ kind: 'empty' });
  });

  it('should send a player or a parent with one choice straight to it', () => {
    expect(goalsLanding([choice('p1', 'Jake', 'Morales')], false)).toEqual({ kind: 'redirect', playerId: 'p1' });
  });

  it('should keep the list for a coach even when the team has one player', () => {
    expect(goalsLanding([choice('p1', 'Jake', 'Morales')], true)).toMatchObject({ kind: 'pick' });
  });

  it('should list several choices by last name, then first name', () => {
    const landing = goalsLanding(
      [choice('p1', 'Zed', 'Morales'), choice('p2', 'Amy', 'Brooks'), choice('p3', 'Al', 'Morales')],
      false,
    );
    expect(landing.kind).toBe('pick');
    expect(landing.kind === 'pick' && landing.choices.map((c) => c.playerId)).toEqual(['p2', 'p3', 'p1']);
  });
});

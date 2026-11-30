import { chooseGamesSeason } from '../season-choice';

describe('chooseGamesSeason', () => {
  it('should take the requested season first', () => {
    expect(chooseGamesSeason('Fall 2026', 'Spring 2027', ['Spring 2027', 'Fall 2026'])).toBe(
      'Fall 2026',
    );
  });

  it("should take the league's current season when none is requested", () => {
    expect(chooseGamesSeason(null, 'Spring 2027', ['Fall 2026'])).toBe('Spring 2027');
  });

  it('should take the first listed season when there is no current season', () => {
    expect(chooseGamesSeason(null, null, ['Spring 2027', 'Fall 2026'])).toBe('Spring 2027');
  });

  it('should be null with no seasons at all', () => {
    expect(chooseGamesSeason(null, null, [])).toBeNull();
  });
});

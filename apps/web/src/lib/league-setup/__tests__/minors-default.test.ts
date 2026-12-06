import { defaultPlayersMayBeMinors } from '../minors-default';

describe('defaultPlayersMayBeMinors', () => {
  it('should start an adult league as no minors', () => {
    expect(defaultPlayersMayBeMinors('adult', 'high_school')).toBe(false);
  });

  it('should start an Adult Recreation level as no minors', () => {
    expect(defaultPlayersMayBeMinors('recreational', 'adult_recreation')).toBe(false);
  });

  it('should start youth leagues as possibly having minors', () => {
    expect(defaultPlayersMayBeMinors('travel', 'youth')).toBe(true);
  });

  it('should start every other level as possibly having minors', () => {
    expect(defaultPlayersMayBeMinors('college', 'college')).toBe(true);
    expect(defaultPlayersMayBeMinors('', '')).toBe(true);
  });
});

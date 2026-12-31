import { Feature } from '@baseball/shared';
import { showsTournaments } from '../more-rows';

describe('showsTournaments', () => {
  it('should be true when any team has tournaments, whichever team is active', () => {
    expect(showsTournaments([{ features: [] }, { features: [Feature.TOURNAMENTS] }])).toBe(true);
  });

  it('should be false when no team has them, or there is no team', () => {
    expect(showsTournaments([{ features: [Feature.PARENT_ACCESS] }])).toBe(false);
    expect(showsTournaments([])).toBe(false);
  });
});

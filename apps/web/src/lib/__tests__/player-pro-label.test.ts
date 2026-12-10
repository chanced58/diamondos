import { describePlayerPro } from '../player-pro-label';

describe('describePlayerPro', () => {
  it('should name the covering plan for roster coverage', () => {
    expect(describePlayerPro({ isPro: true, source: 'roster', sourceName: 'Riverside Hawks 14U', graceUntil: null })).toBe(
      'Pro · Included with Riverside Hawks 14U',
    );
  });

  it('should say Not Pro with no coverage', () => {
    expect(describePlayerPro({ isPro: false, source: 'none', sourceName: null, graceUntil: null })).toBe('Not Pro');
  });

  it('should say a forced-off override is not Pro', () => {
    expect(describePlayerPro({ isPro: false, source: 'override', sourceName: null, graceUntil: null })).toBe(
      'Not Pro · forced off by an override',
    );
  });
});

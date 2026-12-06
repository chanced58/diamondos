import {
  isPromotionCurrent,
  nextPromotionChange,
  promotionRefreshDelay,
  nextSlideIndex,
  promotionDatesForForm,
  promotionStatus,
  promotionWindow,
  withPromotionBlocks,
} from '../league-promotions';

describe('promotionWindow', () => {
  it('should end an ad at midnight after its end date in the zone it was entered in', () => {
    // Daylight saving starts in New York on 2027-03-14: EST at midnight, EDT the next midnight.
    expect(promotionWindow({ startsOn: '2027-03-14', endsOn: '2027-03-14', timeZone: 'America/New_York' })).toEqual({
      startsAt: '2027-03-14T05:00:00.000Z',
      endsAt: '2027-03-15T04:00:00.000Z',
    });
  });

  it('should leave open ends open', () => {
    expect(promotionWindow({ startsOn: null, endsOn: null, timeZone: 'UTC' })).toEqual({ startsAt: null, endsAt: null });
  });

  it('should roll the end over a month and a year', () => {
    expect(promotionWindow({ startsOn: null, endsOn: '2027-12-31', timeZone: 'UTC' }).endsAt).toBe('2028-01-01T00:00:00.000Z');
  });
});

describe('promotionDatesForForm', () => {
  it('should give back the dates as entered whatever zone the editor is in', () => {
    const window = promotionWindow({ startsOn: '2027-04-01', endsOn: '2027-06-30', timeZone: 'America/Los_Angeles' });
    expect(promotionDatesForForm({ ...window, timeZone: 'America/Los_Angeles' })).toEqual({
      startsOn: '2027-04-01',
      endsOn: '2027-06-30',
    });
  });

  it('should give null for open ends', () => {
    expect(promotionDatesForForm({ startsAt: null, endsAt: null, timeZone: 'UTC' })).toEqual({ startsOn: null, endsOn: null });
  });
});

describe('isPromotionCurrent', () => {
  const endsAt = '2027-01-02T00:00:00.000Z';

  it('should treat the end instant as no longer current', () => {
    expect(isPromotionCurrent({ startsAt: null, endsAt }, new Date(endsAt))).toBe(false);
  });

  it('should treat the last moment before the end as current', () => {
    expect(isPromotionCurrent({ startsAt: null, endsAt }, new Date('2027-01-01T23:59:59.999Z'))).toBe(true);
  });

  it('should treat the start instant as current', () => {
    expect(isPromotionCurrent({ startsAt: endsAt, endsAt: null }, new Date(endsAt))).toBe(true);
  });

  it('should treat an item with no dates as current', () => {
    expect(isPromotionCurrent({ startsAt: null, endsAt: null }, new Date())).toBe(true);
  });
});

describe('promotionStatus', () => {
  const now = new Date('2027-05-01T12:00:00.000Z');

  it('should label an item that has not started as scheduled', () => {
    expect(promotionStatus({ startsAt: '2027-05-02T00:00:00.000Z', endsAt: null }, now)).toBe('scheduled');
  });

  it('should label a current item as showing', () => {
    expect(promotionStatus({ startsAt: null, endsAt: '2027-05-02T00:00:00.000Z' }, now)).toBe('showing');
  });

  it('should label an item past its end as ended', () => {
    expect(promotionStatus({ startsAt: null, endsAt: '2027-05-01T00:00:00.000Z' }, now)).toBe('ended');
  });
});

describe('nextSlideIndex', () => {
  it('should wrap forward past the last slide', () => {
    expect(nextSlideIndex(2, 3, 1)).toBe(0);
  });

  it('should wrap backward past the first slide', () => {
    expect(nextSlideIndex(0, 3, -1)).toBe(2);
  });

  it('should stay put with one slide', () => {
    expect(nextSlideIndex(0, 1, 1)).toBe(0);
  });

  it('should give zero with no slides', () => {
    expect(nextSlideIndex(0, 0, 1)).toBe(0);
  });
});

describe('withPromotionBlocks', () => {
  it('should place announcements after the hero and sponsors after the standings', () => {
    expect(withPromotionBlocks(['hero', 'standings', 'leaders'])).toEqual([
      'hero',
      'announcements',
      'standings',
      'sponsors',
      'leaders',
    ]);
  });

  it('should lead with both when there is no hero or standings', () => {
    expect(withPromotionBlocks(['leaders', 'recent'])).toEqual(['announcements', 'sponsors', 'leaders', 'recent']);
  });

  it('should put sponsors right after announcements when the standings are off', () => {
    expect(withPromotionBlocks(['hero', 'leaders'])).toEqual(['hero', 'announcements', 'sponsors', 'leaders']);
  });

  it('should put announcements first when the standings lead', () => {
    expect(withPromotionBlocks(['standings', 'recent'])).toEqual(['announcements', 'standings', 'sponsors', 'recent']);
  });
});

describe('nextPromotionChange', () => {
  const now = new Date('2027-05-01T12:00:00.000Z');

  it('should give the earliest start or end still ahead', () => {
    expect(
      nextPromotionChange(
        [
          { startsAt: '2027-04-01T00:00:00.000Z', endsAt: '2027-06-01T00:00:00.000Z' },
          { startsAt: '2027-05-03T00:00:00.000Z', endsAt: null },
          { startsAt: null, endsAt: '2027-05-02T07:00:00.000Z' },
        ],
        now,
      ),
    ).toBe('2027-05-02T07:00:00.000Z');
  });

  it('should give null when nothing changes later', () => {
    expect(nextPromotionChange([{ startsAt: '2027-04-01T00:00:00.000Z', endsAt: '2027-05-01T12:00:00.000Z' }], now)).toBeNull();
  });
});

describe('promotionRefreshDelay', () => {
  const now = new Date('2027-05-01T12:00:00.000Z');

  it('should wait until just after the change', () => {
    expect(promotionRefreshDelay('2027-05-01T12:10:00.000Z', now)).toBe(10 * 60 * 1000 + 1000);
  });

  it('should check again within a day for a change further off', () => {
    expect(promotionRefreshDelay('2027-09-01T00:00:00.000Z', now)).toBe(24 * 60 * 60 * 1000);
  });

  it('should refresh soon for a change already passed', () => {
    expect(promotionRefreshDelay('2027-05-01T11:00:00.000Z', now)).toBe(1000);
  });

  it('should not refresh without a change or with a bad time', () => {
    expect(promotionRefreshDelay(null, now)).toBeNull();
    expect(promotionRefreshDelay('soon', now)).toBeNull();
  });
});

import { dayNumberOf } from '../local-time';
import { initialTeamStates } from '../team-state';
import type { BookedGame, ScheduleField } from '../types';

const FIELDS: ScheduleField[] = [{ id: 'field-1', timeZone: 'America/Chicago' }];

describe('initialTeamStates', () => {
  it("should file a booked game under its own venue's local day", () => {
    const booked: BookedGame = {
      fieldId: null,
      homeTeamId: 'a',
      awayTeamId: 'b',
      startsAt: '2027-04-03T06:00:00.000Z',
      endsAt: '2027-04-03T08:00:00.000Z',
      countsTowardMatchups: true,
      timeZone: 'America/Los_Angeles',
    };
    const states = initialTeamStates(['a', 'b'], [booked], FIELDS);
    expect([...(states.get('a')?.perDay.keys() ?? [])]).toEqual([dayNumberOf('2027-04-02')]);
    expect([...(states.get('a')?.perWeek.keys() ?? [])]).toEqual(['2027-03-29']);
  });
});

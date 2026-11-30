import { dayNumberOf } from '../local-time';
import { toPlacementSlots } from '../placement-slots';
import { teamCost, type PlacementContext } from '../slot-costs';
import { initialTeamStates } from '../team-state';
import type { BookedGame, ScheduleField } from '../types';

const WEST: ScheduleField = { id: 'west', timeZone: 'Etc/GMT+12' };
const EAST: ScheduleField = { id: 'east', timeZone: 'Pacific/Kiritimati' };

describe('teamCost', () => {
  it('should refuse a slot that overlaps a game held on a field two local days ahead', () => {
    const fields = [WEST, EAST];
    const booked: BookedGame[] = [
      {
        fieldId: EAST.id,
        homeTeamId: 't1',
        awayTeamId: 't3',
        startsAt: '2027-04-04T10:00:00.000Z',
        endsAt: '2027-04-04T12:00:00.000Z',
        countsTowardMatchups: true,
      },
    ];
    const [slot] = toPlacementSlots(
      [
        {
          fieldId: WEST.id,
          startsAt: '2027-04-04T10:30:00.000Z',
          endsAt: '2027-04-04T12:30:00.000Z',
          localDate: '2027-04-03',
          weekKey: '2027-03-29',
        },
      ],
      fields,
    );
    const context: PlacementContext = {
      slots: [slot],
      taken: [false],
      teams: initialTeamStates(['t1', 't2', 't3'], booked, fields),
      maxGamesPerWeek: null,
      pass: { spread: false, doubleheadersFromDay: null, doubleheaderCost: 0, fairness: 1 },
      minimumDoubleheaders: 0,
      compactDays: true,
      fieldGames: new Map(),
    };
    expect(context.teams.get('t1')?.perDay.has(dayNumberOf('2027-04-05'))).toBe(true);

    expect(teamCost(context, 't1', 't2', slot)).toBeNull();
    expect(teamCost(context, 't2', 't1', slot)).not.toBeNull();
  });
});

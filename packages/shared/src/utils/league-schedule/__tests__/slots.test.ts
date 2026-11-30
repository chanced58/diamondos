import type { ScheduleSettings } from '../../../validation/league-schedule';
import { buildScheduleSlots } from '../slots';
import type { BookedGame, ScheduleField } from '../types';

const FIELD_ID = '11111111-1111-4111-8111-111111111111';
const CHICAGO: ScheduleField = { id: FIELD_ID, timeZone: 'America/Chicago' };

function settingsFor(overrides: Partial<ScheduleSettings> & { windows?: ScheduleSettings['fields'][0]['windows'] }) {
  const { windows, ...rest } = overrides;
  return {
    season: 'Spring',
    startDate: '2027-04-03',
    endDate: '2027-04-03',
    daysPlayed: [6],
    fields: [{ fieldId: FIELD_ID, windows: windows ?? [{ day: 6, opens: '09:00', closes: '17:00' }] }],
    gameLengthMinutes: 135,
    datesOff: [],
    matchups: { mode: 'balanced', gamesPerOpponent: 1 },
    allowDoubleheaders: true,
    maxGamesPerWeek: null,
    ...rest,
  } as ScheduleSettings;
}

describe('buildScheduleSlots', () => {
  it('packs back-to-back starts that end by closing time', () => {
    const slots = buildScheduleSlots(settingsFor({}), [CHICAGO], []);
    // April 3 2027 is CDT (UTC-5)
    expect(slots.map((slot) => slot.startsAt)).toEqual([
      '2027-04-03T14:00:00.000Z',
      '2027-04-03T16:15:00.000Z',
      '2027-04-03T18:30:00.000Z',
    ]);
    expect(slots[0]).toMatchObject({ fieldId: FIELD_ID, endsAt: '2027-04-03T16:15:00.000Z', localDate: '2027-04-03' });
  });

  it('uses the offset in effect on a spring-forward day', () => {
    const slots = buildScheduleSlots(
      settingsFor({
        startDate: '2027-03-14',
        endDate: '2027-03-14',
        daysPlayed: [0],
        gameLengthMinutes: 120,
        windows: [{ day: 0, opens: '09:00', closes: '13:00' }],
      }),
      [CHICAGO],
      [],
    );
    expect(slots[0].startsAt).toBe('2027-03-14T14:00:00.000Z');
    expect(slots).toHaveLength(2);
  });

  it('leaves out a game the spring-forward hour pushes past closing time', () => {
    const slots = buildScheduleSlots(
      settingsFor({
        startDate: '2027-03-14',
        endDate: '2027-03-14',
        daysPlayed: [0],
        gameLengthMinutes: 120,
        windows: [{ day: 0, opens: '01:00', closes: '03:00' }],
      }),
      [CHICAGO],
      [],
    );
    expect(slots).toEqual([]);
  });

  it('keeps a game that ends by closing time on a fall-back day', () => {
    const slots = buildScheduleSlots(
      settingsFor({
        startDate: '2027-11-07',
        endDate: '2027-11-07',
        daysPlayed: [0],
        gameLengthMinutes: 120,
        windows: [{ day: 0, opens: '01:00', closes: '03:00' }],
      }),
      [CHICAGO],
      [],
    );
    expect(slots.map((slot) => [slot.startsAt, slot.endsAt])).toEqual([
      ['2027-11-07T06:00:00.000Z', '2027-11-07T08:00:00.000Z'],
    ]);
  });

  it('skips dates off and days not played', () => {
    expect(buildScheduleSlots(settingsFor({ datesOff: ['2027-04-03'] }), [CHICAGO], [])).toEqual([]);
    expect(buildScheduleSlots(settingsFor({ daysPlayed: [0] }), [CHICAGO], [])).toEqual([]);
  });

  it('removes only the slots a booked game overlaps on that field', () => {
    const booked: BookedGame = {
      fieldId: FIELD_ID,
      homeTeamId: 'a',
      awayTeamId: 'b',
      startsAt: '2027-04-03T16:30:00.000Z', // 11:30 local
      endsAt: '2027-04-03T18:00:00.000Z', // 13:00 local
      countsTowardMatchups: true,
    };
    const slots = buildScheduleSlots(settingsFor({}), [CHICAGO], [booked]);
    expect(slots.map((slot) => slot.startsAt)).toEqual(['2027-04-03T14:00:00.000Z', '2027-04-03T18:30:00.000Z']);
  });

  it('ignores bookings on other fields or with no field', () => {
    const other = {
      homeTeamId: 'a',
      awayTeamId: 'b',
      startsAt: '2027-04-03T14:00:00.000Z',
      endsAt: '2027-04-03T20:00:00.000Z',
      countsTowardMatchups: true,
    };
    const slots = buildScheduleSlots(settingsFor({}), [CHICAGO], [
      { ...other, fieldId: 'other' },
      { ...other, fieldId: null },
    ]);
    expect(slots).toHaveLength(3);
  });

  it('yields nothing when the window is shorter than a game', () => {
    const slots = buildScheduleSlots(
      settingsFor({ gameLengthMinutes: 120, windows: [{ day: 6, opens: '09:00', closes: '10:00' }] }),
      [CHICAGO],
      [],
    );
    expect(slots).toEqual([]);
  });

  it('keys a Sunday to the Monday of its Monday-Sunday week', () => {
    const slots = buildScheduleSlots(
      settingsFor({
        startDate: '2027-04-04',
        endDate: '2027-04-04',
        daysPlayed: [0],
        windows: [{ day: 0, opens: '09:00', closes: '12:00' }],
      }),
      [CHICAGO],
      [],
    );
    expect(slots[0].weekKey).toBe('2027-03-29');
  });

  it('skips fields missing from the field list and sorts by start then field', () => {
    const second: ScheduleField = { id: '00000000-0000-4000-8000-000000000000', timeZone: 'America/Chicago' };
    const settings = settingsFor({});
    settings.fields.push({ fieldId: second.id, windows: [{ day: 6, opens: '09:00', closes: '11:30' }] });
    settings.fields.push({ fieldId: 'missing', windows: [{ day: 6, opens: '09:00', closes: '17:00' }] });
    const slots = buildScheduleSlots(settings, [CHICAGO, second], []);
    expect(slots.map((slot) => [slot.startsAt, slot.fieldId])).toEqual([
      ['2027-04-03T14:00:00.000Z', second.id],
      ['2027-04-03T14:00:00.000Z', FIELD_ID],
      ['2027-04-03T16:15:00.000Z', FIELD_ID],
      ['2027-04-03T18:30:00.000Z', FIELD_ID],
    ]);
  });
});

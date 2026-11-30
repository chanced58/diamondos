import type { ScheduleSettings } from '@baseball/shared';
import { formStateFromSettings, toScheduleSettings } from '../schedule-form-model';
import { dateHeading, groupGamesByLocalDate } from '../draft-display';
import type { DraftGameView } from '@/lib/services/league-schedule/schedule-drafts';
import type { PlayingField } from '@/lib/services/playing-fields/playing-fields';

const FIELD_A = '11111111-1111-4111-8111-111111111111';
const FIELD_B = '22222222-2222-4222-8222-222222222222';
const FIELDS = [
  { id: FIELD_A, displayName: 'Riverside – Field 1' },
  { id: FIELD_B, displayName: 'Riverside – Field 2' },
];

const SETTINGS: ScheduleSettings = {
  season: 'Spring 2027',
  startDate: '2027-04-03',
  endDate: '2027-06-26',
  daysPlayed: [6, 0],
  fields: [
    {
      fieldId: FIELD_A,
      windows: [
        { day: 6, opens: '09:00', closes: '18:00' },
        { day: 0, opens: '12:00', closes: '17:00' },
      ],
    },
  ],
  gameLengthMinutes: 135,
  datesOff: ['2027-05-29'],
  matchups: { mode: 'division_weighted', sameDivision: 2, otherDivision: 1 },
  allowDoubleheaders: true,
  maxGamesPerWeek: null,
};

describe('schedule form model', () => {
  it('should round-trip saved settings through the form', () => {
    const state = formStateFromSettings(SETTINGS, FIELDS, 'Ignored');
    expect(state.fields[FIELD_B]).toEqual({ checked: false, windows: {} });
    const result = toScheduleSettings(state, FIELDS);
    expect(result).toEqual({
      ok: true,
      settings: { ...SETTINGS, daysPlayed: [6, 0] },
    });
  });

  it('should default to balanced with one game per opponent and a 120-minute game', () => {
    const state = formStateFromSettings(null, FIELDS, 'Spring 2027');
    expect(state.season).toBe('Spring 2027');
    expect(state.matchupMode).toBe('balanced');
    expect(state.gamesPerOpponent).toBe('1');
    expect(state.gameLengthMinutes).toBe('120');
  });

  it('should drop a saved field that is no longer active', () => {
    const state = formStateFromSettings(SETTINGS, [FIELDS[1]!], 'x');
    expect(Object.keys(state.fields)).toEqual([FIELD_B]);
  });

  it('should require a window on a checked field and both times of a pair', () => {
    const state = formStateFromSettings(SETTINGS, FIELDS, 'x');
    state.fields[FIELD_B] = { checked: true, windows: { 6: { opens: '09:00', closes: '' } } };
    expect(toScheduleSettings(state, FIELDS)).toEqual({
      ok: false,
      errors: ['Riverside – Field 2: Sat needs both an opening and a closing time.'],
    });
    state.fields[FIELD_B] = { checked: true, windows: {} };
    expect(toScheduleSettings(state, FIELDS)).toEqual({
      ok: false,
      errors: ['Riverside – Field 2 needs hours on at least one day played.'],
    });
  });

  it('should ignore windows on days that are not played', () => {
    const state = formStateFromSettings(SETTINGS, FIELDS, 'x');
    state.daysPlayed = [6];
    const result = toScheduleSettings(state, FIELDS);
    expect(result.ok && result.settings.fields[0]!.windows).toEqual([
      { day: 6, opens: '09:00', closes: '18:00' },
    ]);
  });

  it('should show the shared schema messages with their field label', () => {
    const state = formStateFromSettings(SETTINGS, FIELDS, 'x');
    state.gameLengthMinutes = '';
    expect(toScheduleSettings(state, FIELDS)).toEqual({
      ok: false,
      errors: ['Game length: Enter a number.'],
    });
    state.gameLengthMinutes = '120';
    state.endDate = '2027-01-01';
    expect(toScheduleSettings(state, FIELDS)).toEqual({
      ok: false,
      errors: ['Last day: The end date cannot be before the start date.'],
    });
  });
});

describe('draft display', () => {
  const field = (id: string, name: string, timeZone: string): PlayingField => ({
    id,
    name,
    parkName: null,
    displayName: name,
    address: null,
    latitude: null,
    longitude: null,
    placeId: null,
    timeZone,
    notes: null,
    isActive: true,
    sharedWithOrganization: false,
  });
  const game = (id: string, fieldId: string, startsAt: string): DraftGameView => ({
    id,
    homeTeamId: 'h',
    awayTeamId: 'a',
    fieldId,
    startsAt,
    durationMinutes: 120,
    check: { blocking: null, flags: [] },
  });

  it('should group games by the local date in their field zone and sort by start then field', () => {
    const fields = [
      field(FIELD_A, 'B Park', 'America/Chicago'),
      field(FIELD_B, 'A Park', 'America/Chicago'),
    ];
    // 2027-04-04T03:00Z is 22:00 on Apr 3 in Chicago.
    const groups = groupGamesByLocalDate(
      [
        game('1', FIELD_A, '2027-04-04T03:00:00Z'),
        game('2', FIELD_A, '2027-04-03T14:00:00Z'),
        game('3', FIELD_B, '2027-04-03T14:00:00Z'),
      ],
      fields,
    );
    expect(groups.map((group) => group.date)).toEqual(['2027-04-03']);
    expect(groups[0]!.games.map((display) => display.game.id)).toEqual(['3', '2', '1']);
    expect(groups[0]!.games[2]!.time).toBe('22:00');
  });

  it('should write the date heading day first', () => {
    expect(dateHeading('2027-04-03')).toBe('Sat 3 Apr');
  });
});

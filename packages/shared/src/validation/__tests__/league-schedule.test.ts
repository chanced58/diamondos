import { createLeagueGameInputSchema, updateLeagueGameInputSchema } from '../league-games';
import { createPlayingFieldInputSchema, updatePlayingFieldInputSchema } from '../playing-fields';
import {
  draftActionInputSchema,
  draftGameInputSchema,
  scheduleSettingsSchema,
} from '../league-schedule';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const settings = {
  season: 'Spring 2027',
  startDate: '2027-03-01',
  endDate: '2027-05-30',
  daysPlayed: [6, 0],
  fields: [{ fieldId: id(1), windows: [{ day: 6, opens: '09:00', closes: '17:00' }] }],
  gameLengthMinutes: 120,
  datesOff: ['2027-04-04'],
  matchups: { mode: 'balanced' as const, gamesPerOpponent: 2 },
  allowDoubleheaders: false,
  maxGamesPerWeek: null,
};

describe('scheduleSettingsSchema', () => {
  it('should accept valid settings', () => {
    expect(scheduleSettingsSchema.safeParse(settings).success).toBe(true);
  });

  it('should accept zero games against other divisions', () => {
    const result = scheduleSettingsSchema.safeParse({
      ...settings,
      matchups: { mode: 'division_weighted', sameDivision: 3, otherDivision: 0 },
    });
    expect(result.success).toBe(true);
  });

  it.each([
    ['end before start', { endDate: '2027-02-01' }],
    ['span over 366 days', { endDate: '2028-03-05' }],
    ['no days played', { daysPlayed: [] }],
    ['duplicate days', { daysPlayed: [1, 1] }],
    ['day out of range', { daysPlayed: [7] }],
    ['no fields', { fields: [] }],
    [
      'window closing before it opens',
      { fields: [{ fieldId: id(1), windows: [{ day: 6, opens: '10:00', closes: '10:00' }] }] },
    ],
    ['field with no windows', { fields: [{ fieldId: id(1), windows: [] }] }],
    ['game length under 30', { gameLengthMinutes: 20 }],
    ['a start date that does not exist', { startDate: '2027-02-30' }],
    ['an end date in month 13', { endDate: '2027-13-01' }],
    ['a date off that does not exist', { datesOff: ['2027-04-31'] }],
    [
      'overlapping windows on one field and day',
      {
        fields: [
          {
            fieldId: id(1),
            windows: [
              { day: 6, opens: '09:00', closes: '13:00' },
              { day: 6, opens: '12:00', closes: '17:00' },
            ],
          },
        ],
      },
    ],
    [
      'overlapping windows for one field listed twice',
      {
        fields: [
          { fieldId: id(1), windows: [{ day: 6, opens: '09:00', closes: '13:00' }] },
          { fieldId: id(1), windows: [{ day: 6, opens: '10:00', closes: '11:00' }] },
        ],
      },
    ],
  ])('should reject %s', (_name, patch) => {
    expect(scheduleSettingsSchema.safeParse({ ...settings, ...patch }).success).toBe(false);
  });

  it('should accept a leap day and windows that only touch or fall on other days or fields', () => {
    const result = scheduleSettingsSchema.safeParse({
      ...settings,
      startDate: '2028-02-29',
      endDate: '2028-05-30',
      datesOff: ['2028-03-01'],
      fields: [
        {
          fieldId: id(1),
          windows: [
            { day: 6, opens: '09:00', closes: '13:00' },
            { day: 6, opens: '13:00', closes: '17:00' },
            { day: 0, opens: '10:00', closes: '12:00' },
          ],
        },
        { fieldId: id(2), windows: [{ day: 6, opens: '10:00', closes: '12:00' }] },
      ],
    });
    expect(result.success).toBe(true);
  });

  it('should say which date does not exist', () => {
    const result = scheduleSettingsSchema.safeParse({ ...settings, datesOff: ['2027-02-29'] });
    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.issues[0]).toMatchObject({
      path: ['datesOff', 0],
      message: 'That date does not exist.',
    });
  });
});

describe('draftGameInputSchema', () => {
  const draft = {
    leagueId: id(9),
    homeTeamId: id(2),
    awayTeamId: id(3),
    fieldId: id(1),
    date: '2027-03-06',
    time: '10:00',
    durationMinutes: 120,
  };

  it('should reject a team playing itself', () => {
    expect(draftGameInputSchema.safeParse({ ...draft, awayTeamId: id(2) }).success).toBe(false);
    expect(draftGameInputSchema.safeParse(draft).success).toBe(true);
  });
});

describe('draftActionInputSchema', () => {
  it('should take the reviewed draft and its integer revision, both optional', () => {
    expect(
      draftActionInputSchema.safeParse({ leagueId: id(1), draftId: id(2), revision: 0 }).success,
    ).toBe(true);
    expect(draftActionInputSchema.safeParse({ leagueId: id(1) }).success).toBe(true);
  });

  it('should reject a revision that is not a non-negative integer', () => {
    for (const revision of ['3', -1, 1.5]) {
      expect(draftActionInputSchema.safeParse({ leagueId: id(1), revision }).success).toBe(false);
    }
  });
});

describe('createLeagueGameInputSchema', () => {
  const base = {
    leagueId: id(9),
    homeTeamId: id(2),
    awayTeamId: id(3),
    date: '2027-03-06',
    time: '10:00',
  };

  it('should accept a field without a time zone', () => {
    expect(createLeagueGameInputSchema.safeParse({ ...base, fieldId: id(1) }).success).toBe(true);
  });

  it('should reject neither a field nor a time zone', () => {
    expect(createLeagueGameInputSchema.safeParse(base).success).toBe(false);
  });

  it('should accept a time zone and venue without a field', () => {
    const result = createLeagueGameInputSchema.safeParse({
      ...base,
      timeZone: 'America/Chicago',
      venueName: 'Park',
    });
    expect(result.success).toBe(true);
  });

  it('should reject a field together with a venue name', () => {
    const result = createLeagueGameInputSchema.safeParse({
      ...base,
      fieldId: id(1),
      venueName: 'Park',
    });
    expect(result.success).toBe(false);
  });
});

describe('updateLeagueGameInputSchema', () => {
  it('should let a field and venue be cleared with null', () => {
    const result = updateLeagueGameInputSchema.safeParse({
      leagueGameId: id(5),
      fieldId: null,
      venueName: null,
    });
    expect(result.success).toBe(true);
  });

  it('should reject a field together with a typed venue, as create does', () => {
    const result = updateLeagueGameInputSchema.safeParse({
      leagueGameId: id(5),
      fieldId: id(1),
      venueName: 'Park',
    });
    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.issues[0]).toMatchObject({
      path: ['venueName'],
      message: 'Pick a field or type a venue, not both.',
    });
  });

  it('should accept a field with the venue cleared, or a venue with the field cleared', () => {
    const fieldOnly = { leagueGameId: id(5), fieldId: id(1), venueName: null };
    const venueOnly = { leagueGameId: id(5), fieldId: null, venueName: 'Park' };
    expect(updateLeagueGameInputSchema.safeParse(fieldOnly).success).toBe(true);
    expect(updateLeagueGameInputSchema.safeParse(venueOnly).success).toBe(true);
  });
});

describe('playing field inputs', () => {
  it('should require a name and reject unknown keys', () => {
    expect(createPlayingFieldInputSchema.safeParse({ leagueId: id(9), name: '' }).success).toBe(false);
    expect(
      createPlayingFieldInputSchema.safeParse({ leagueId: id(9), name: 'F1', extra: 1 }).success,
    ).toBe(false);
  });

  it('should let an update clear optional fields with null', () => {
    const result = updatePlayingFieldInputSchema.safeParse({
      leagueId: id(9),
      fieldId: id(1),
      parkName: null,
      notes: null,
    });
    expect(result.success).toBe(true);
  });
});

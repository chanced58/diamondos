import { createLeagueGameInputSchema, updateLeagueGameInputSchema } from '../league-games';
import { createPlayingFieldInputSchema, updatePlayingFieldInputSchema } from '../playing-fields';
import { draftGameInputSchema, scheduleSettingsSchema } from '../league-schedule';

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
  ])('should reject %s', (_name, patch) => {
    expect(scheduleSettingsSchema.safeParse({ ...settings, ...patch }).success).toBe(false);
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

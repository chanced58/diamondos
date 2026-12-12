import {
  leagueRegistrationSettingsSchema,
  registrationPeriodInputSchema,
  registrationPlayerSchema,
  registrationQuestionInputSchema,
  registrationSubmissionSchema,
} from '../registration';
import {
  REGISTRATION_MAX_BODY_BYTES,
  REGISTRATION_MAX_PLAYERS,
  REGISTRATION_MAX_QUESTIONS,
  REGISTRATION_MAX_TEXT_ANSWER_LENGTH,
} from '../../utils/registration';

const ID = '11111111-1111-4111-8111-111111111111';
const player = {
  firstName: 'Sam', lastName: 'Lee', dateOfBirth: '2016-05-01', periodLeagueId: ID,
};
const submission = {
  periodId: ID, idempotencyKey: ID,
  parent: { firstName: 'Pat', lastName: 'Lee', email: 'pat@example.com', phone: '555-123-4567' },
  emergency: { name: 'Kim Lee', phone: '555-123-4567' },
  players: [player], waiverAccepted: true, waiverSha256: 'a'.repeat(64), questionsRevision: 0,
};

const without = (value: object, key: string) => Object.fromEntries(Object.entries(value).filter(([k]) => k !== key));

describe('registrationSubmissionSchema', () => {
  it('should accept a valid submission and default answers', () => {
    const r = registrationSubmissionSchema.safeParse(submission);
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.players[0].answers).toEqual({});
  });
  it('should refuse more than 30 answers for a player', () => {
    const answers = Object.fromEntries(Array.from({ length: 31 }, (_, i) => [`q${i}`, 'x']));
    expect(registrationPlayerSchema.safeParse({ ...player, answers }).success).toBe(false);
    expect(registrationPlayerSchema.safeParse({ ...player, answers: Object.fromEntries(Object.entries(answers).slice(0, 30)) }).success).toBe(true);
  });
  it('should accept six players and refuse seven', () => {
    expect(registrationSubmissionSchema.safeParse({ ...submission, players: Array(6).fill(player) }).success).toBe(true);
    expect(registrationSubmissionSchema.safeParse({ ...submission, players: Array(7).fill(player) }).success).toBe(false);
  });
  it('should require a lowercase hex SHA-256 of the waiver shown', () => {
    expect(registrationSubmissionSchema.safeParse({ ...submission, waiverSha256: 'a'.repeat(64) }).success).toBe(true);
    expect(registrationSubmissionSchema.safeParse({ ...submission, waiverSha256: 'A'.repeat(64) }).success).toBe(false);
    expect(registrationSubmissionSchema.safeParse({ ...submission, waiverSha256: 'abc' }).success).toBe(false);
    expect(registrationSubmissionSchema.safeParse(without(submission, 'waiverSha256')).success).toBe(false);
  });
  it('should require the questions revision the form showed, a whole number from 0', () => {
    expect(registrationSubmissionSchema.safeParse({ ...submission, questionsRevision: 3 }).success).toBe(true);
    expect(registrationSubmissionSchema.safeParse({ ...submission, questionsRevision: -1 }).success).toBe(false);
    expect(registrationSubmissionSchema.safeParse({ ...submission, questionsRevision: 1.5 }).success).toBe(false);
    expect(registrationSubmissionSchema.safeParse(without(submission, 'questionsRevision')).success).toBe(false);
  });
  it('should refuse an unaccepted waiver', () => {
    expect(registrationSubmissionSchema.safeParse({ ...submission, waiverAccepted: false }).success).toBe(false);
  });
});

describe('REGISTRATION_MAX_BODY_BYTES', () => {
  it('should hold the largest valid submission, every answer escaped at 6 bytes a character', () => {
    // U+0001 survives trimming and JSON-escapes to \u0001, the most bytes a character takes.
    const longest = '\u0001'.repeat(REGISTRATION_MAX_TEXT_ANSWER_LENGTH);
    const answers = Object.fromEntries(
      Array.from({ length: REGISTRATION_MAX_QUESTIONS }, (_, i) => [`11111111-1111-4111-8111-${String(i).padStart(12, '0')}`, longest]),
    );
    const fullName = 'x'.repeat(60);
    const fullPlayer = { ...player, firstName: fullName, lastName: fullName, gender: 'female', answers };
    const largest = {
      ...submission,
      parent: { firstName: fullName, lastName: fullName, email: `${'a'.repeat(188)}@example.com`, phone: '5'.repeat(30) },
      emergency: { name: 'x'.repeat(120), phone: '5'.repeat(30) },
      players: Array(REGISTRATION_MAX_PLAYERS).fill(fullPlayer),
      website: '',
    };
    expect(registrationSubmissionSchema.safeParse(largest).success).toBe(true);
    expect(Buffer.byteLength(JSON.stringify(largest), 'utf8')).toBeLessThanOrEqual(REGISTRATION_MAX_BODY_BYTES);
  });
});

describe('registrationPlayerSchema', () => {
  afterEach(() => jest.useRealTimers());
  it('should refuse a date of birth after today and accept today', () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-11T12:00:00Z'));
    expect(registrationPlayerSchema.safeParse({ ...player, dateOfBirth: '2026-12-12' }).success).toBe(false);
    expect(registrationPlayerSchema.safeParse({ ...player, dateOfBirth: '2026-12-11' }).success).toBe(true);
  });
  it('should refuse a date that is not on the calendar', () => {
    expect(registrationPlayerSchema.safeParse({ ...player, dateOfBirth: '2016-02-30' }).success).toBe(false);
  });
});

describe('registrationQuestionInputSchema', () => {
  const base = { label: 'Size', helpText: null, kind: 'single_choice' as const, options: ['S', 'M'], required: false, leagueIds: null };
  it('should accept a choice question with two options', () => {
    expect(registrationQuestionInputSchema.safeParse(base).success).toBe(true);
  });
  it('should refuse a single_choice with one option', () => {
    expect(registrationQuestionInputSchema.safeParse({ ...base, options: ['S'] }).success).toBe(false);
  });
  it('should refuse duplicate options and options on a text question', () => {
    expect(registrationQuestionInputSchema.safeParse({ ...base, options: ['S', 'S'] }).success).toBe(false);
    expect(registrationQuestionInputSchema.safeParse({ ...base, kind: 'short_text' }).success).toBe(false);
  });
});

describe('leagueRegistrationSettingsSchema', () => {
  const base = {
    leagueId: ID, periodId: ID, ageMin: 9, ageMax: 10, feeCents: 5000, paymentInstructions: null, capacity: null,
    expectedUpdatedAt: '2026-12-11T10:00:00.123456+00:00',
  };
  it('should refuse an age minimum above the maximum', () => {
    expect(leagueRegistrationSettingsSchema.safeParse({ ...base, ageMin: 11, ageMax: 10 }).success).toBe(false);
    expect(leagueRegistrationSettingsSchema.safeParse(base).success).toBe(true);
  });
});

describe('registrationPeriodInputSchema', () => {
  const base = {
    organizationId: ID, seasonName: 'Spring 2027', opensAt: '2027-01-01T00:00:00Z', closesAt: '2027-02-01T00:00:00Z',
    timeZone: 'America/Chicago', ageAsOf: '2027-04-30', introText: null, waiverText: 'I agree.',
    contactEmail: 'a@b.com', leagues: [{ leagueId: ID, isOffered: true }],
  };
  it('should require closing after opening', () => {
    expect(registrationPeriodInputSchema.safeParse(base).success).toBe(true);
    expect(registrationPeriodInputSchema.safeParse({ ...base, closesAt: base.opensAt }).success).toBe(false);
  });
  it('should refuse a time zone that is not an IANA zone', () => {
    expect(registrationPeriodInputSchema.safeParse({ ...base, timeZone: 'America/Chigaco' }).success).toBe(false);
    expect(registrationPeriodInputSchema.safeParse({ ...base, timeZone: 'Europe/London' }).success).toBe(true);
  });
});

import {
  CANNOT_EDIT_PROFILE_MESSAGE,
  HANDLE_RULE_MESSAGE,
  playerProfileFieldsSchema,
  playerProfileQuerySchema,
  updatePlayerProfileSchema,
} from '../player-profile';

const USER = 'aaaaaaaa-1111-4111-8111-111111111111';
const issueFor = (fields: unknown) => {
  const parsed = playerProfileFieldsSchema.safeParse(fields);
  return parsed.success ? null : parsed.error.issues[0]?.message;
};

describe('playerProfileFieldsSchema', () => {
  it('should clear fields sent as null or blank and leave out those not sent', () => {
    expect(playerProfileFieldsSchema.parse({ headline: '  ', bio: null, gpa: null })).toEqual({
      headline: null,
      bio: null,
      gpa: null,
    });
  });

  it('should trim lists and drop blank lines', () => {
    expect(playerProfileFieldsSchema.parse({ achievements: [' Captain ', '', '  '] })).toEqual({ achievements: ['Captain'] });
  });

  it('should lower-case the handle', () => {
    expect(playerProfileFieldsSchema.parse({ handle: ' Sam-R ' })).toEqual({ handle: 'sam-r' });
    expect(issueFor({ handle: 'a b' })).toBe(HANDLE_RULE_MESSAGE);
  });

  it.each([
    [{ gpa: 5.01 }, 'GPA runs 0–5.'],
    [{ satScore: 1700 }, 'SAT scores run 400–1600.'],
    [{ actScore: 0 }, 'ACT scores run 1–36.'],
    [{ sixtyYardDashSeconds: 100 }, 'Enter the 60-yard time in seconds, like 6.9.'],
    [{ popTimeSeconds: 10 }, 'Enter pop time in seconds, like 1.95.'],
    [{ heightInches: -1 }, 'Enter height as a whole number of inches.'],
    [{ weightLbs: Number.NaN }, 'Enter weight as a whole number of pounds.'],
    [{ exitVelocityMph: 40000 }, 'Enter exit velo as a whole number of mph.'],
  ])('should refuse %j naming the field', (fields, message) => {
    expect(issueFor(fields)).toBe(message);
  });

  it('should accept the values at the edges', () => {
    expect(issueFor({ gpa: 5, satScore: 400, actScore: 36, sixtyYardDashSeconds: 99.99, popTimeSeconds: 9.99 })).toBeNull();
  });
});

describe('player ids', () => {
  it('should lower-case the id', () => {
    expect(playerProfileQuerySchema.parse({ playerUserId: ` ${USER.toUpperCase()} ` })).toEqual({ playerUserId: USER });
  });

  it('should answer an id that is no user with the access message', () => {
    const parsed = updatePlayerProfileSchema.safeParse({ playerUserId: 'nope' });
    expect(parsed.error?.issues[0]?.message).toBe(CANNOT_EDIT_PROFILE_MESSAGE);
  });
});

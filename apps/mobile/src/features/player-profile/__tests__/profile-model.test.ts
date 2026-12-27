import { academicFacts, formatHeight, measurableFacts, visibilityState } from '../profile-display';
import { formFromProfile, mergeDraft, toProfileFields } from '../profile-form-model';

const profile = {
  userId: 'u1', handle: 'sam', isPublic: false, visibility: 'private' as const, headline: 'SS', bio: null, profilePhotoUrl: null,
  heightInches: 73, weightLbs: null, gpa: 3.5, satScore: null, actScore: null, targetMajors: ['Business', 'Kinesiology'],
  sixtyYardDashSeconds: 6.9, exitVelocityMph: 88, pitchVelocityMph: null, popTimeSeconds: null, achievements: [], updatedAt: 'v1',
};
const form = formFromProfile(profile);

describe('the profile form', () => {
  it('should send back what it was filled from, blanks as null', () => {
    expect(toProfileFields(form)).toEqual({
      fields: {
        handle: 'sam', headline: 'SS', bio: null, heightInches: 73, weightLbs: null, gpa: 3.5, satScore: null, actScore: null,
        targetMajors: ['Business', 'Kinesiology'], sixtyYardDashSeconds: 6.9, exitVelocityMph: 88, pitchVelocityMph: null,
        popTimeSeconds: null, achievements: [],
      },
    });
  });

  it('should read one major or achievement per line', () => {
    expect(toProfileFields({ ...form, achievements: ' Captain \n\nAll-conference' })).toMatchObject({
      fields: { achievements: ['Captain', 'All-conference'] },
    });
  });

  it('should take a comma as the decimal point, for keypads that have no other', () => {
    expect(toProfileFields({ ...form, sixtyYardDashSeconds: '6,9' })).toMatchObject({ fields: { sixtyYardDashSeconds: 6.9 } });
  });

  it.each([
    [{ satScore: '1700' }, 'SAT scores run 400–1600.'],
    [{ gpa: 'abc' }, 'GPA runs 0–5.'],
    [{ weightLbs: '180.5' }, 'Enter weight as a whole number of pounds.'],
    [{ popTimeSeconds: '.' }, 'Enter pop time in seconds, like 1.95.'],
    [{ handle: '' }, 'Handle must be 3–32 characters using lowercase letters, numbers, hyphen, or underscore.'],
  ])('should refuse %j, naming the field', (typed, error) => {
    expect(toProfileFields({ ...form, ...typed })).toEqual({ error });
  });
});

describe('mergeDraft', () => {
  it('should keep edited fields, take the latest for the rest and name those both changed', () => {
    const draft = { ...form, bio: 'Mine', gpa: '3.8', headline: 'Same' };
    const latest = { ...form, bio: 'Theirs', weightLbs: '185', headline: 'Same' };
    expect(mergeDraft(form, draft, latest)).toEqual({
      values: { ...form, bio: 'Mine', gpa: '3.8', headline: 'Same', weightLbs: '185' },
      overlapping: ['Bio'],
    });
  });
});

describe('profile facts', () => {
  it('should list only what the player filled in, zero included', () => {
    expect(measurableFacts(profile)).toEqual([
      { label: 'Height', value: '6\'1"' },
      { label: '60-yard', value: '6.9 s' },
      { label: 'Exit velo', value: '88 mph' },
    ]);
    expect(academicFacts({ ...profile, gpa: 0 })).toEqual([{ label: 'GPA', value: '0.00' }]);
    expect(formatHeight(72)).toBe('6\'0"');
  });
});

describe('visibilityState', () => {
  it.each([
    ['private', true, 'publish', false],
    ['private', false, null, false],
    ['public', true, 'make_private', true],
    ['unlisted', true, 'make_private', true],
    // The page is a 404 once Pro ends, so there is nothing to share, but it can still be made private.
    ['public', false, 'make_private', false],
  ] as const)('should offer the right action when %s with Pro %s', (visibility, isPro, action, canShare) => {
    expect(visibilityState({ visibility, isPublic: visibility === 'public' }, isPro)).toMatchObject({ action, canShare });
  });

  it('should name an unlisted profile as unlisted when Pro has ended', () => {
    expect(visibilityState({ visibility: 'unlisted', isPublic: false }, false).message).toContain('set to unlisted');
  });
});

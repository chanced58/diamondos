import {
  searchCustomersInputSchema,
  setFeatureOverrideInputSchema,
  setTierFeatureInputSchema,
} from '../plan-features';

const id = '11111111-1111-4111-8111-111111111111';
const override = { entityType: 'team', entityId: id, feature: 'player_pro', state: 'on' };

describe('plan feature schemas', () => {
  it('should reject a search shorter than two characters', () => {
    expect(searchCustomersInputSchema.safeParse({ query: ' a ' }).success).toBe(false);
  });

  it('should default a search to every type on page 0', () => {
    const parsed = searchCustomersInputSchema.parse({ query: ' ab ' });
    expect(parsed.query).toBe('ab');
    expect(parsed.page).toBe(0);
    expect(parsed.types).toHaveLength(5);
  });

  it('should treat an empty note as no note', () => {
    expect(setFeatureOverrideInputSchema.parse({ ...override, note: '  ' }).note).toBeUndefined();
  });

  it('should reject a note over 500 characters', () => {
    expect(
      setFeatureOverrideInputSchema.safeParse({ ...override, note: 'x'.repeat(501) }).success,
    ).toBe(false);
  });

  it('should accept an edit that saw no override', () => {
    expect(setFeatureOverrideInputSchema.parse({ ...override, expectAbsent: true }).expectAbsent).toBe(true);
  });

  it('should reject an edit that names both a version and no override', () => {
    expect(
      setFeatureOverrideInputSchema.safeParse({
        ...override,
        expectAbsent: true,
        expectedUpdatedAt: '2026-12-10T10:00:00.123456+00:00',
      }).success,
    ).toBe(false);
  });

  it('should reject enterprise as a tier cell', () => {
    expect(
      setTierFeatureInputSchema.safeParse({ tier: 'enterprise', feature: 'spray_charts', included: true })
        .success,
    ).toBe(false);
  });
});

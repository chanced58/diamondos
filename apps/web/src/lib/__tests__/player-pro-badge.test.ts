import { proBadge } from '../player-pro-badge';

const format = (iso: string) => `date(${iso})`;

describe('proBadge', () => {
  it('should read Player Pro · Active for a player who pays', () => {
    expect(proBadge({ isPro: true, source: 'own', sourceName: null, graceUntil: null }, format)).toEqual({
      label: 'Player Pro · Active',
      note: null,
    });
  });

  it('should name the plan that includes it', () => {
    expect(proBadge({ isPro: true, source: 'roster', sourceName: 'Eagles', graceUntil: null }, format)).toEqual({
      label: 'Player Pro · Included with Eagles',
      note: null,
    });
  });

  it('should show when grace ends, with a note', () => {
    expect(
      proBadge({ isPro: true, source: 'grace', sourceName: null, graceUntil: '2027-01-06T10:07:00Z' }, format),
    ).toEqual({ label: 'Player Pro · Included until date(2027-01-06T10:07:00Z)', note: "From a former team's plan." });
  });

  it('should read Player Pro · Active for Pro granted by an admin override', () => {
    expect(proBadge({ isPro: true, source: 'override', sourceName: null, graceUntil: null }, format)).toEqual({
      label: 'Player Pro · Active',
      note: null,
    });
  });

  it('should read Free when an admin override removes Pro', () => {
    expect(proBadge({ isPro: false, source: 'override', sourceName: null, graceUntil: null }, format)).toEqual({
      label: 'Free',
      note: null,
    });
  });

  it('should read Free without Pro', () => {
    expect(proBadge({ isPro: false, source: 'none', sourceName: null, graceUntil: null }, format)).toEqual({
      label: 'Free',
      note: null,
    });
  });
});

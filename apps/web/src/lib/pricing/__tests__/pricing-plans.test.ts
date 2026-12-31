import { APP_TIERS, DEFAULT_TIER_FEATURES, Feature, FEATURE_CATALOG } from '@baseball/shared';
import { buildPricingModel, buildPricingSections, tierFeatureMapFromRows } from '../pricing-plans';
import { priceFromCents } from '../prices';

const DEFAULTS = {
  free: DEFAULT_TIER_FEATURES.free,
  starter: DEFAULT_TIER_FEATURES.starter,
  pro: DEFAULT_TIER_FEATURES.pro,
  all_star: DEFAULT_TIER_FEATURES.all_star,
};

describe('buildPricingModel', () => {
  it('should offer the four plans, featuring Pro, each pointing at the contact page', () => {
    const { plans } = buildPricingModel(DEFAULTS);
    expect(plans.map((p) => [p.name, p.featured, p.ctaHref])).toEqual([
      ['Free', false, '/contact?plan=free'],
      ['Starter', false, '/contact?plan=starter'],
      ['Pro', true, '/contact?plan=pro'],
      ['All-Star', false, '/contact?plan=all_star'],
    ]);
    expect(plans.map((p) => p.buildsOn)).toEqual([null, 'Free', 'Starter', 'Pro']);
  });

  it('should show the prices billing charges', () => {
    const { plans } = buildPricingModel(DEFAULTS);
    expect(plans.map((p) => [p.price.amount, p.price.period])).toEqual([
      ['$0', 'per team'],
      ['$3.99', 'per team / month'],
      ['$5.99', 'per team / month'],
      ['$7.99', 'per team / month'],
    ]);
  });

  it('should describe each plan by what it is for', () => {
    expect(buildPricingModel(DEFAULTS).plans.map((p) => p.tagline)).toEqual([
      'Try it with your team: roster, scoring and stats for up to 10 games a year.',
      'A full season for your team, with parents, tournaments and facility bookings.',
      'Everything a coaching staff needs: messaging, practice planning and pitch count compliance.',
      'Scouting, AI practice tools, custom branding and league management.',
    ]);
  });

  it('should list on each card only what that plan adds over the one before', () => {
    const [free, starter, pro, allStar] = buildPricingModel(DEFAULTS).plans;
    expect(free.highlights).toEqual(expect.arrayContaining(['Player logins', '10 games a year', 'Up to 3 coaching staff']));
    expect(free.highlights).not.toContain('Tournaments');
    expect(free.highlights).not.toContain('Tournaments & facilities');
    expect(free.highlights).not.toContain('Parent access');
    expect(starter.highlights).toEqual(['Unlimited games', 'Tournaments', 'Facilities', 'Parent access']);
    expect(pro.highlights).toEqual(
      expect.arrayContaining(['Team announcements', 'Direct messages', 'Practice planning', 'Unlimited coaching staff', 'Goals & notes']),
    );
    expect(pro.highlights).not.toContain('Parent access');
    expect(allStar.highlights).toEqual(['Opponent tracking', 'League-wide stats', 'AI practice tools', 'Custom branding', 'League management']);
  });

  it('should follow the tier map it is given, not the defaults', () => {
    const custom = { free: new Set<string>(), starter: new Set<string>([Feature.CUSTOM_BRANDING]), pro: new Set<string>([Feature.CUSTOM_BRANDING]), all_star: new Set<string>([Feature.CUSTOM_BRANDING]) };
    const [free, starter, pro] = buildPricingModel(custom).plans;
    expect(free.highlights).not.toContain('Parent access');
    expect(starter.highlights).toEqual(['Custom branding']);
    expect(pro.highlights).toEqual([]);
  });

  it('should list everything a tier includes when it lacks a feature of the tier before it', () => {
    const allStar = new Set<string>(DEFAULT_TIER_FEATURES.all_star);
    allStar.delete(Feature.DIRECT_MESSAGES);
    const plans = buildPricingModel({ ...DEFAULTS, all_star: allStar }).plans;
    expect(plans[3].buildsOn).toBeNull();
    expect(plans[3].highlights).toEqual(expect.arrayContaining(['Player logins', 'Unlimited coaching staff', 'Team announcements', 'Opponent tracking']));
    expect(plans[3].highlights).not.toContain('Direct messages');
    expect(plans[2].buildsOn).toBe('Starter');
  });

  it('should give Free one staff line that follows the tier map', () => {
    const free = new Set<string>([...DEFAULT_TIER_FEATURES.free, Feature.UNLIMITED_STAFF]);
    const starter = new Set<string>([...DEFAULT_TIER_FEATURES.starter, Feature.UNLIMITED_STAFF]);
    const [freeCard, starterCard] = buildPricingModel({ ...DEFAULTS, free, starter }).plans;
    expect(freeCard.highlights).toContain('Unlimited coaching staff');
    expect(freeCard.highlights).not.toContain('Up to 3 coaching staff');
    expect(freeCard.highlights.filter((line) => line.includes('coaching staff'))).toHaveLength(1);
    expect(starterCard.highlights).not.toContain('Unlimited coaching staff');
  });
});

describe('buildPricingSections', () => {
  it('should have cells for every team plan by default, and only for the tiers asked', () => {
    expect(buildPricingSections(DEFAULTS, APP_TIERS)).toEqual(buildPricingSections(DEFAULTS));
    const rows = buildPricingSections(DEFAULTS, ['starter', 'pro'] as typeof APP_TIERS[number][]).flatMap((s) => s.rows);
    expect(rows.every((row) => Object.keys(row.cells).join() === 'starter,pro')).toBe(true);
  });

  it('should put every team feature in one section, after the core every team gets', () => {
    const sections = buildPricingSections(DEFAULTS);
    expect(sections[0]).toMatchObject({ key: 'core', title: 'Every team' });
    expect(sections[0].rows.every((row) => row.cells.free === true && row.cells.pro === true)).toBe(true);
    const keys = sections.slice(1).flatMap((s) => s.rows.map((r) => r.key));
    const teamKeys = FEATURE_CATALOG.filter((e) => e.scope === 'team').map((e) => e.key);
    expect(keys.sort()).toEqual([...teamKeys].sort());
    expect(keys).not.toContain(Feature.PLAYER_PRO);
  });

  it('should list games, tournaments and facilities under Schedule, right after the core', () => {
    const section = buildPricingSections(DEFAULTS)[1];
    expect(section).toMatchObject({ key: 'schedule', title: 'Schedule' });
    expect(section.rows.map((r) => r.key)).toEqual([Feature.UNLIMITED_GAMES, Feature.TOURNAMENTS, Feature.FACILITIES]);
  });

  it('should show the game limit as a note instead of a check', () => {
    const games = buildPricingSections(DEFAULTS)
      .flatMap((s) => s.rows)
      .find((row) => row.key === Feature.UNLIMITED_GAMES);
    expect(games).toMatchObject({
      label: 'Games',
      cells: { free: '10 a year', starter: 'Unlimited', pro: 'Unlimited', all_star: 'Unlimited' },
    });
  });

  it('should list the calendar feed with the roster and schedule, and nothing paid as core', () => {
    const core = buildPricingSections(DEFAULTS)[0].rows;
    expect(core.find((r) => r.key === 'roster_schedule')?.description).toBe(
      'Players, games, events, seasons, RSVPs and a calendar feed.',
    );
    expect(core.map((r) => r.key)).not.toContain('tournaments');
  });

  it('should promise the live score to the team, not to families, since Free has no parent access', () => {
    expect(buildPricingSections(DEFAULTS)[0].rows.find((r) => r.key === 'scoring')?.description).toBe(
      'Score on the phone, even offline, with a live score for your team.',
    );
  });

  it('should show the staff limit as a note instead of a check', () => {
    const staff = buildPricingSections(DEFAULTS)
      .flatMap((s) => s.rows)
      .find((row) => row.key === Feature.UNLIMITED_STAFF);
    expect(staff).toMatchObject({ label: 'Coaching staff', cells: { free: 'Up to 3', starter: 'Up to 3', pro: 'Unlimited', all_star: 'Unlimited' } });
  });

  it('should mark announcements as from Pro and parent access as from Starter', () => {
    const rows = buildPricingSections(DEFAULTS).flatMap((s) => s.rows);
    expect(rows.find((r) => r.key === Feature.ANNOUNCEMENT_CHANNELS)?.cells).toEqual({ free: false, starter: false, pro: true, all_star: true });
    expect(rows.find((r) => r.key === Feature.PARENT_ACCESS)?.cells).toEqual({ free: false, starter: true, pro: true, all_star: true });
  });
});

describe('priceFromCents', () => {
  it('should say what the amount is per', () => {
    expect(priceFromCents(1999, 'base')).toEqual({ amount: '$19.99', period: 'base / month' });
  });

  it('should leave an undecided price blank rather than call it free', () => {
    expect(priceFromCents(null)).toEqual({ amount: null, period: null });
  });

  it('should show $0 only for a price of zero', () => {
    expect(priceFromCents(0)).toEqual({ amount: '$0', period: 'per team' });
    expect(priceFromCents(399)).toEqual({ amount: '$3.99', period: 'per team / month' });
  });
});

describe('tierFeatureMapFromRows', () => {
  it('should read enterprise as All-Star and drop unknown tiers and features', () => {
    const map = tierFeatureMapFromRows([
      { tier: 'enterprise', feature: Feature.CUSTOM_BRANDING },
      { tier: 'starter', feature: 'multi_team_billing' },
      { tier: 'platinum', feature: Feature.SPRAY_CHARTS },
      { tier: 'free', feature: Feature.PARENT_ACCESS },
    ]);
    expect([...map.all_star]).toEqual([Feature.CUSTOM_BRANDING]);
    expect([...map.pro]).toEqual([]);
    expect([...map.starter]).toEqual([]);
    expect([...map.free]).toEqual([Feature.PARENT_ACCESS]);
  });
});

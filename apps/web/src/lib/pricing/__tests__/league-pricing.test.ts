import { DEFAULT_TIER_FEATURES, Feature, LEAGUE_PLAN_FEATURES } from '@baseball/shared';
import { reportError } from '@/lib/errors/report-error';
import { buildLeaguePricingModel, parseTeamCount } from '../league-pricing';
import { loadLeagueFeatures } from '../load-pricing';

jest.mock('@/lib/errors/report-error', () => ({ reportError: jest.fn() }));
jest.mock('@/lib/supabase/stateless-client', () => ({ createClient: jest.fn() }));

const DEFAULTS = {
  free: DEFAULT_TIER_FEATURES.free,
  starter: DEFAULT_TIER_FEATURES.starter,
  pro: DEFAULT_TIER_FEATURES.pro,
  all_star: DEFAULT_TIER_FEATURES.all_star,
};

const model = buildLeaguePricingModel(DEFAULTS, LEAGUE_PLAN_FEATURES);

function row(key: string, from = model) {
  const found = from.sections.flatMap((s) => s.rows).find((r) => r.key === key);
  if (!found) throw new Error(`no row ${key}`);
  return found;
}

describe('buildLeaguePricingModel', () => {
  it('should show three plans with a base and a per-team price', () => {
    expect(model.plans.map((p) => [p.name, p.base.amount, p.perTeam.amount])).toEqual([
      ['Starter', '$19.99', '$1.99'],
      ['Pro', '$29.99', '$2.99'],
      ['All-Star', '$39.99', '$3.99'],
    ]);
    expect(model.plans.map((p) => p.ctaHref)).toEqual([
      '/contact?plan=league_starter',
      '/contact?plan=league_pro',
      '/contact?plan=league_all_star',
    ]);
    expect(model.plans.map((p) => [p.base.period, p.perTeam.period])).toEqual(
      Array(3).fill(['base / month', 'per team / month']),
    );
    expect(model.plans.map((p) => p.featured)).toEqual([false, true, false]);
  });

  it('should include the league tools on every plan and league-wide stats only on All-Star', () => {
    expect(row('schedule_builder').cells).toEqual({ starter: true, pro: true, all_star: true });
    expect(row(Feature.LEAGUE_WIDE_STATS).cells).toEqual({ starter: false, pro: false, all_star: true });
    expect(row(Feature.CUSTOM_REGISTRATION_FORM).cells).toEqual({ starter: false, pro: true, all_star: true });
  });

  it('should tick a league tool only where the tier or the league plans include it', () => {
    const without = buildLeaguePricingModel(DEFAULTS, new Set());
    for (const key of ['schedule_builder', 'playing_fields', 'announcements_sponsors', 'import_seasons']) {
      expect(row(key, without).cells).toEqual({ starter: false, pro: false, all_star: true });
    }
    expect(without.plans[0].highlights).not.toContain('Schedule builder and league games');
    expect(without.plans[2].highlights).toContain('Schedule builder and league games');
  });

  it('should promise on a card only what the edited tier map includes', () => {
    const pro = new Set([...DEFAULTS.pro].filter((key) => key !== Feature.CUSTOM_REGISTRATION_FORM));
    const allStar = new Set([...DEFAULTS.all_star].filter((key) => key !== Feature.LEAGUE_WIDE_STATS));
    const edited = buildLeaguePricingModel({ ...DEFAULTS, pro, all_star: allStar }, LEAGUE_PLAN_FEATURES);
    const cardText = (index: number) => [edited.plans[index].tagline, ...edited.plans[index].highlights].join(' ');
    expect(row(Feature.CUSTOM_REGISTRATION_FORM, edited).cells.pro).toBe(false);
    expect(cardText(1)).not.toMatch(/registration/i);
    expect(row(Feature.LEAGUE_WIDE_STATS, edited).cells.all_star).toBe(false);
    expect(cardText(2)).not.toMatch(/stats/i);
    // The taglines name no feature, so no other edit can make one untrue.
    for (const { tagline } of edited.plans) {
      expect(tagline).not.toMatch(/stats|scout|AI|brand|messag|practice|pitch|parent|tournament|facilit|registration|tools/);
    }
  });

  it('should list league tools, what every league has, then what each team gets', () => {
    expect(model.sections.map((s) => s.title).slice(0, 3)).toEqual(['League tools', 'Every league', 'What each team gets']);
    expect(model.sections.map((s) => s.key)).not.toContain('league');
    expect(row('awards').cells).toEqual({ starter: true, pro: true, all_star: true });
    expect(row(Feature.PARENT_ACCESS).cells).toEqual({ starter: true, pro: true, all_star: true });
    const keys = model.sections.flatMap((s) => s.rows.map((r) => r.key));
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).not.toContain(Feature.LEAGUE_MANAGEMENT);
  });

  it('should say on each card which team plan the teams get and what it adds', () => {
    const [starter, pro, allStar] = model.plans;
    expect(starter.buildsOn).toBeNull();
    expect(starter.highlights).toEqual([
      'Your teams get Starter',
      'Schedule builder and league games',
      'Playing fields',
      'Announcements & sponsors',
      'Import past seasons',
    ]);
    expect(pro.buildsOn).toBe('Starter');
    expect(pro.highlights).toEqual(['Your teams get Pro', 'Custom registration form']);
    expect(allStar.highlights).toEqual(['Your teams get All-Star', 'League-wide stats']);
  });

  it('should list everything a plan includes when it lacks a feature of the plan before it', () => {
    const allStar = new Set<string>(DEFAULT_TIER_FEATURES.all_star);
    allStar.delete(Feature.CUSTOM_REGISTRATION_FORM);
    const card = buildLeaguePricingModel({ ...DEFAULTS, all_star: allStar }, LEAGUE_PLAN_FEATURES).plans[2];
    expect(card.buildsOn).toBeNull();
    expect(card.highlights).toContain('Playing fields');
    expect(card.highlights).not.toContain('Custom registration form');
  });
});

describe('loadLeagueFeatures', () => {
  const db = (result: unknown) => ({ from: () => ({ select: async () => result }) }) as never;

  it('should read what every paid league plan adds', async () => {
    const features = await loadLeagueFeatures(db({ data: [{ feature: Feature.SPRAY_CHARTS }], error: null }));
    expect([...features]).toEqual([Feature.SPRAY_CHARTS]);
  });

  it('should fall back to the shared list and report when the read fails', async () => {
    const error = new Error('down');
    await expect(loadLeagueFeatures(db({ data: null, error }))).resolves.toBe(LEAGUE_PLAN_FEATURES);
    expect(reportError).toHaveBeenCalledWith('pricing.load', error);
  });
});

describe('parseTeamCount', () => {
  it.each([['1', 1], ['22', 22], [' 10 ', 10], ['500', 500]])('should read "%s"', (typed, count) => {
    expect(parseTeamCount(typed)).toBe(count);
  });

  it.each(['', '0', '-3', '2.5', '501', 'abc', '1e2'])('should refuse "%s"', (typed) => {
    expect(parseTeamCount(typed)).toBeNull();
  });
});

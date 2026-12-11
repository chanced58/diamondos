import {
  APP_TIERS,
  FEATURE_CATALOG,
  FREE_STAFF_LIMIT,
  Feature,
  SubscriptionTier,
  type FeatureCatalogEntry,
  type FeatureCategory,
} from '@baseball/shared';
import { PLAN_PRICES, type PlanPrice } from './prices';

/**
 * The public pricing page's model (`/pricing`), built from the feature catalog
 * and the tier map, so the page always says what `/admin/plans` grants. Pure:
 * the page loads the tier map and passes it in.
 */

export type PricingTier = (typeof APP_TIERS)[number];

/** A comparison cell: included, not included, or a short note (the Free staff limit). */
export type PricingCell = boolean | string;

export interface PricingRow {
  key: string;
  label: string;
  description: string;
  cells: Record<PricingTier, PricingCell>;
}

export interface PricingSection {
  key: string;
  title: string;
  rows: PricingRow[];
}

export interface PricingPlanCard {
  tier: PricingTier;
  name: string;
  tagline: string;
  price: PlanPrice;
  /** The tier the card says it builds on ("Everything in Free, plus"), null for the first. */
  buildsOn: string | null;
  /** What this tier adds over the one before it, in catalog order. */
  highlights: string[];
  ctaLabel: string;
  ctaHref: string;
  featured: boolean;
}

export interface PricingModel {
  plans: PricingPlanCard[];
  sections: PricingSection[];
}

export type TierFeatureMap = Readonly<Record<PricingTier, ReadonlySet<string>>>;

const PLAN_NAMES: Record<PricingTier, string> = {
  [SubscriptionTier.FREE]: 'Free',
  [SubscriptionTier.STARTER]: 'Starter',
  [SubscriptionTier.PRO]: 'Pro',
};

const PLAN_TAGLINES: Record<PricingTier, string> = {
  [SubscriptionTier.FREE]: 'Run your team: roster, schedule, scoring and stats, with players and parents signed in.',
  [SubscriptionTier.STARTER]: 'Everything a coaching staff needs: messaging, practice planning and pitch count compliance.',
  [SubscriptionTier.PRO]: 'Scouting, AI practice tools, custom branding and league management.',
};

const CTA_LABELS: Record<PricingTier, string> = {
  [SubscriptionTier.FREE]: 'Get started',
  [SubscriptionTier.STARTER]: 'Contact us',
  [SubscriptionTier.PRO]: 'Contact us',
};

const FEATURED_TIER: PricingTier = SubscriptionTier.STARTER;

/** Comparison sections in page order; each catalog category lands in one. */
const SECTION_TITLES: Array<[FeatureCategory | 'core', string]> = [
  ['core', 'Every team'],
  ['scoring', 'Scoring'],
  ['stats', 'Stats'],
  ['roster', 'Roster & players'],
  ['communication', 'Communication'],
  ['practice', 'Practices'],
  ['compliance', 'Compliance'],
  ['league', 'Leagues'],
];

/**
 * What every plan includes with no feature key behind it. Keep in step with the
 * matrix in docs/superpowers/specs/2026-12-11-plan-matrix-and-pricing-design.md.
 */
export const CORE_INCLUDED: ReadonlyArray<{ key: string; label: string; description: string }> = [
  { key: 'roster_schedule', label: 'Roster & schedule', description: 'Players, games, events, seasons and RSVPs.' },
  { key: 'scoring', label: 'Pitch-by-pitch scoring', description: 'Score on the phone, even offline, with a live score for families.' },
  { key: 'basic_stats', label: 'Box scores & season stats', description: 'Standard batting and pitching lines for every player.' },
  { key: 'player_logins', label: 'Player logins', description: 'Invite players to see the team schedule and their stats.' },
  { key: 'tournaments', label: 'Tournaments & facilities', description: 'Tournament teams and games, facility bookings and a calendar feed.' },
  { key: 'training', label: 'Coach training', description: 'The DiamondOS coaching curriculum and certification.' },
];

/** Catalog features shown on the page: team plans only (Player Pro is its own add-on). */
function teamFeatures(): FeatureCatalogEntry[] {
  return FEATURE_CATALOG.filter((entry) => entry.scope === 'team');
}

function cellFor(entry: FeatureCatalogEntry, tier: PricingTier, tierFeatures: TierFeatureMap): PricingCell {
  const included = tierFeatures[tier].has(entry.key);
  if (entry.key === Feature.UNLIMITED_STAFF) return included ? 'Unlimited' : `Up to ${FREE_STAFF_LIMIT}`;
  return included;
}

function staffLabel(entry: FeatureCatalogEntry): string {
  return entry.key === Feature.UNLIMITED_STAFF ? 'Coaching staff' : entry.label;
}

export function buildPricingSections(tierFeatures: TierFeatureMap): PricingSection[] {
  const allTiers = (value: PricingCell) =>
    Object.fromEntries(APP_TIERS.map((tier) => [tier, value])) as Record<PricingTier, PricingCell>;

  const rowsByCategory = new Map<string, PricingRow[]>();
  rowsByCategory.set(
    'core',
    CORE_INCLUDED.map((item) => ({ ...item, cells: allTiers(true) })),
  );
  for (const entry of teamFeatures()) {
    const rows = rowsByCategory.get(entry.category) ?? [];
    rows.push({
      key: entry.key,
      label: staffLabel(entry),
      description: entry.description,
      cells: Object.fromEntries(APP_TIERS.map((tier) => [tier, cellFor(entry, tier, tierFeatures)])) as Record<
        PricingTier,
        PricingCell
      >,
    });
    rowsByCategory.set(entry.category, rows);
  }

  return SECTION_TITLES.flatMap(([key, title]) => {
    const rows = rowsByCategory.get(key) ?? [];
    return rows.length > 0 ? [{ key, title, rows }] : [];
  });
}

/** Features a tier has that the tier before it lacks, as card bullet points. */
function highlightsFor(tier: PricingTier, previous: PricingTier | null, tierFeatures: TierFeatureMap): string[] {
  const has = (t: PricingTier, key: string) => tierFeatures[t].has(key);
  const added = teamFeatures().filter((entry) => has(tier, entry.key) && (previous === null || !has(previous, entry.key)));
  const labels = added.map((entry) => (entry.key === Feature.UNLIMITED_STAFF ? 'Unlimited coaching staff' : entry.label));
  if (previous !== null) return labels;
  // The first plan lists what every team gets, then its own extras.
  return [...CORE_INCLUDED.map((item) => item.label), `Up to ${FREE_STAFF_LIMIT} coaching staff`, ...labels];
}

export function buildPricingModel(tierFeatures: TierFeatureMap): PricingModel {
  const plans = APP_TIERS.map((tier, index): PricingPlanCard => {
    const previous = index === 0 ? null : APP_TIERS[index - 1];
    return {
      tier,
      name: PLAN_NAMES[tier],
      tagline: PLAN_TAGLINES[tier],
      price: PLAN_PRICES[tier],
      buildsOn: previous ? PLAN_NAMES[previous] : null,
      highlights: highlightsFor(tier, previous, tierFeatures),
      ctaLabel: CTA_LABELS[tier],
      ctaHref: `/contact?plan=${tier}`,
      featured: tier === FEATURED_TIER,
    };
  });
  return { plans, sections: buildPricingSections(tierFeatures) };
}

/** Rows of `plan_tier_features` to the map the model takes; unknown tiers and keys are dropped. */
export function tierFeatureMapFromRows(rows: ReadonlyArray<{ tier: string; feature: string }>): TierFeatureMap {
  const known = new Set<string>(FEATURE_CATALOG.map((entry) => entry.key));
  const map = Object.fromEntries(APP_TIERS.map((tier) => [tier, new Set<string>()])) as Record<PricingTier, Set<string>>;
  for (const row of rows) {
    const tier = (row.tier === 'enterprise' ? SubscriptionTier.PRO : row.tier) as PricingTier;
    if (!(tier in map) || !known.has(row.feature)) continue;
    map[tier].add(row.feature);
  }
  return map;
}

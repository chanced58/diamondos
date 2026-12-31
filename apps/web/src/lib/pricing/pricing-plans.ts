import {
  APP_TIERS,
  FEATURE_CATALOG,
  FREE_GAME_LIMIT,
  STAFF_LIMIT,
  Feature,
  PLAN_NAMES,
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

/** A comparison cell: included, not included, or a short note (the game and staff limits). */
export type PricingCell = boolean | string;

export interface PricingRow {
  key: string;
  label: string;
  description: string;
  /** One cell per tier the table compares. */
  cells: Partial<Record<PricingTier, PricingCell>>;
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
  /**
   * The tier the card says it builds on ("Everything in Free, plus"): null for the first, and for a tier
   * that lacks one of the previous tier's features (its card then lists everything it includes).
   */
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

const PLAN_TAGLINES: Record<PricingTier, string> = {
  [SubscriptionTier.FREE]: `Try it with your team: roster, scoring and stats for up to ${FREE_GAME_LIMIT} games a year.`,
  [SubscriptionTier.STARTER]: 'A full season for your team, with parents, tournaments and facility bookings.',
  [SubscriptionTier.PRO]: 'Everything a coaching staff needs: messaging, practice planning and pitch count compliance.',
  [SubscriptionTier.ALL_STAR]: 'Scouting, AI practice tools, custom branding and league management.',
};

const CTA_LABELS: Record<PricingTier, string> = {
  [SubscriptionTier.FREE]: 'Get started',
  [SubscriptionTier.STARTER]: 'Contact us',
  [SubscriptionTier.PRO]: 'Contact us',
  [SubscriptionTier.ALL_STAR]: 'Contact us',
};

const FEATURED_TIER: PricingTier = SubscriptionTier.PRO;

/** Comparison sections in page order; each catalog category lands in one. */
const SECTION_TITLES: Array<[FeatureCategory | 'core', string]> = [
  ['core', 'Every team'],
  ['schedule', 'Schedule'],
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
 * matrix in docs/superpowers/specs/2026-12-30-four-plan-tiers-design.md.
 */
export const CORE_INCLUDED: ReadonlyArray<{ key: string; label: string; description: string }> = [
  { key: 'roster_schedule', label: 'Roster & schedule', description: 'Players, games, events, seasons, RSVPs and a calendar feed.' },
  { key: 'scoring', label: 'Pitch-by-pitch scoring', description: 'Score on the phone, even offline, with a live score for your team.' },
  { key: 'basic_stats', label: 'Box scores & season stats', description: 'Standard batting and pitching lines for every player.' },
  { key: 'player_logins', label: 'Player logins', description: 'Invite players to see the team schedule and their stats.' },
  { key: 'training', label: 'Coach training', description: 'The InningLink coaching curriculum and certification.' },
];

/** Catalog features shown on the page: team plans only (Player Pro is its own add-on). */
function teamFeatures(): FeatureCatalogEntry[] {
  return FEATURE_CATALOG.filter((entry) => entry.scope === 'team');
}

/**
 * Features that lift a limit every plan has: the page shows the limit itself, not a check mark, in the
 * table's cell and on the card.
 */
const LIMITS: Partial<Record<Feature, { label: string; limited: string; limitedLine: string; unlimitedLine: string }>> = {
  [Feature.UNLIMITED_GAMES]: {
    label: 'Games',
    limited: `${FREE_GAME_LIMIT} a year`,
    limitedLine: `${FREE_GAME_LIMIT} games a year`,
    unlimitedLine: 'Unlimited games',
  },
  [Feature.UNLIMITED_STAFF]: {
    label: 'Coaching staff',
    limited: `Up to ${STAFF_LIMIT}`,
    limitedLine: `Up to ${STAFF_LIMIT} coaching staff`,
    unlimitedLine: 'Unlimited coaching staff',
  },
};

function cellFor(entry: FeatureCatalogEntry, tier: PricingTier, tierFeatures: TierFeatureMap): PricingCell {
  const included = tierFeatures[tier].has(entry.key);
  const limit = LIMITS[entry.key];
  if (limit) return included ? 'Unlimited' : limit.limited;
  return included;
}

/** A row's cells, one for each of `tiers`. */
export function cellsFor(tiers: readonly PricingTier[], cell: (tier: PricingTier) => PricingCell): PricingRow['cells'] {
  return Object.fromEntries(tiers.map((tier) => [tier, cell(tier)]));
}

export function buildPricingSections(
  tierFeatures: TierFeatureMap,
  tiers: readonly PricingTier[] = APP_TIERS,
): PricingSection[] {

  const rowsByCategory = new Map<string, PricingRow[]>();
  rowsByCategory.set(
    'core',
    CORE_INCLUDED.map((item) => ({ ...item, cells: cellsFor(tiers, () => true) })),
  );
  for (const entry of teamFeatures()) {
    const rows = rowsByCategory.get(entry.category) ?? [];
    rows.push({
      key: entry.key,
      label: LIMITS[entry.key]?.label ?? entry.label,
      description: entry.description,
      cells: cellsFor(tiers, (tier) => cellFor(entry, tier, tierFeatures)),
    });
    rowsByCategory.set(entry.category, rows);
  }

  return SECTION_TITLES.flatMap(([key, title]) => {
    const rows = rowsByCategory.get(key) ?? [];
    return rows.length > 0 ? [{ key, title, rows }] : [];
  });
}

/** Whether `tier` includes every team feature `previous` has (the card can say "Everything in <previous>"). */
export function inheritsFrom(tier: PricingTier, previous: PricingTier, tierFeatures: TierFeatureMap): boolean {
  return teamFeatures().every((entry) => !tierFeatures[previous].has(entry.key) || tierFeatures[tier].has(entry.key));
}

/** A feature's line on a card. A limit's line follows the same cell the comparison table shows. */
function highlightLine(entry: FeatureCatalogEntry, tier: PricingTier, tierFeatures: TierFeatureMap): string {
  const limit = LIMITS[entry.key];
  if (!limit) return entry.label;
  return tierFeatures[tier].has(entry.key) ? limit.unlimitedLine : limit.limitedLine;
}

/** Everything a tier includes: what every team gets, its limit lines, then its features in catalog order. */
function fullHighlights(tier: PricingTier, tierFeatures: TierFeatureMap): string[] {
  const limits = teamFeatures().filter((entry) => LIMITS[entry.key]);
  const included = teamFeatures().filter((entry) => !LIMITS[entry.key] && tierFeatures[tier].has(entry.key));
  return [
    ...CORE_INCLUDED.map((item) => item.label),
    ...[...limits, ...included].map((entry) => highlightLine(entry, tier, tierFeatures)),
  ];
}

/**
 * The card's bullet points. A tier that includes everything the tier before it has lists only what it
 * adds ("Everything in Starter, plus"); otherwise (the first tier, or a tier map edited at /admin/plans so
 * a higher tier lacks a lower one's feature) it lists everything it includes, so the card never promises
 * what the comparison table shows as missing.
 */
function highlightsFor(tier: PricingTier, previous: PricingTier | null, tierFeatures: TierFeatureMap): string[] {
  if (previous === null || !inheritsFrom(tier, previous, tierFeatures)) return fullHighlights(tier, tierFeatures);
  const added = teamFeatures().filter((entry) => tierFeatures[tier].has(entry.key) && !tierFeatures[previous].has(entry.key));
  return added.map((entry) => highlightLine(entry, tier, tierFeatures));
}

export function buildPricingModel(tierFeatures: TierFeatureMap): PricingModel {
  const plans = APP_TIERS.map((tier, index): PricingPlanCard => {
    const previous = index === 0 ? null : APP_TIERS[index - 1];
    const buildsOn = previous !== null && inheritsFrom(tier, previous, tierFeatures) ? PLAN_NAMES[previous] : null;
    return {
      tier,
      name: PLAN_NAMES[tier],
      tagline: PLAN_TAGLINES[tier],
      price: PLAN_PRICES[tier],
      buildsOn,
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
    const tier = (row.tier === 'enterprise' ? SubscriptionTier.ALL_STAR : row.tier) as PricingTier;
    if (!(tier in map) || !known.has(row.feature)) continue;
    map[tier].add(row.feature);
  }
  return map;
}

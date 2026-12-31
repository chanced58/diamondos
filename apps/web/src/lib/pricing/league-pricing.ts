import { FEATURE_CATALOG, Feature, PLAN_NAMES, SubscriptionTier } from '@baseball/shared';
import { contactHref } from '@/lib/billing/format';
import { BILLING_PRICES } from '@/lib/billing/prices';
import { priceFromCents, type PlanPrice } from './prices';
import {
  buildPricingSections,
  cellsFor,
  inheritsFrom,
  type PricingPlanCard,
  type PricingRow,
  type PricingSection,
  type PricingTier,
  type TierFeatureMap,
} from './pricing-plans';

/**
 * The league pricing page's model (`/pricing/leagues`), built from the tier map
 * and what every paid league plan adds to it. Pure: the page loads both and
 * passes them in.
 */

/** The plans a league can buy; there is no Free one. */
export const LEAGUE_TIERS = [SubscriptionTier.STARTER, SubscriptionTier.PRO, SubscriptionTier.ALL_STAR] as const;

export type LeaguePlanCard = Omit<PricingPlanCard, 'price'> & { base: PlanPrice; perTeam: PlanPrice };

export interface LeaguePricingModel {
  plans: LeaguePlanCard[];
  sections: PricingSection[];
}

export const MAX_CALCULATOR_TEAMS = 500;

/** The number of teams typed into the cost calculator; null unless a whole number from 1 to 500. */
export function parseTeamCount(value: string): number | null {
  const typed = value.trim();
  if (!/^\d+$/.test(typed)) return null;
  const count = Number(typed);
  return count >= 1 && count <= MAX_CALCULATOR_TEAMS ? count : null;
}

const TAGLINES: Record<(typeof LEAGUE_TIERS)[number], string> = {
  [SubscriptionTier.STARTER]: 'League tools, with parents, tournaments and facility bookings for your teams.',
  [SubscriptionTier.PRO]: 'Messaging, practice planning and pitch count compliance for your teams, and your own registration questions.',
  [SubscriptionTier.ALL_STAR]: 'League-wide stats, with scouting, AI practice tools and custom branding for your teams.',
};

/** League tools that come with league management, which has no row of its own. */
const MANAGEMENT_TOOLS: ReadonlyArray<{ key: string; label: string; description: string }> = [
  {
    key: 'schedule_builder',
    label: 'Schedule builder and league games',
    description: 'For leagues that schedule their own games: build a season, publish it and run its games.',
  },
  {
    key: 'playing_fields',
    label: 'Playing fields',
    description: 'For leagues that schedule their own games: save your fields and avoid double bookings.',
  },
  {
    key: 'announcements_sponsors',
    label: 'Announcements & sponsors',
    description: 'League news and sponsor ads on your league home page.',
  },
  {
    key: 'import_seasons',
    label: 'Import past seasons',
    description: 'Bring your league history over from Home Team Online.',
  },
];

/** League tools that are features of their own, shown as the tier map has them. */
const FEATURE_TOOLS: readonly Feature[] = [Feature.CUSTOM_REGISTRATION_FORM, Feature.LEAGUE_WIDE_STATS];

/** What a league has with or without a plan. */
const EVERY_LEAGUE: ReadonlyArray<{ key: string; label: string; description: string }> = [
  { key: 'public_page', label: 'Public league page', description: 'A home page for your league and its teams.' },
  { key: 'standings_leaders', label: 'Standings and leaders', description: 'Standings and league leaders from scored games.' },
  { key: 'awards', label: 'Awards', description: 'Champions and your own league awards, season by season.' },
  { key: 'registration', label: 'Online registration', description: 'Families register players online, and you review them.' },
];

function leagueToolRows(features: TierFeatureMap): PricingRow[] {
  const managed = MANAGEMENT_TOOLS.map((tool) => ({
    ...tool,
    cells: cellsFor(LEAGUE_TIERS, (tier) => features[tier].has(Feature.LEAGUE_MANAGEMENT)),
  }));
  const own = FEATURE_TOOLS.flatMap((feature) =>
    FEATURE_CATALOG.filter((entry) => entry.key === feature).map((entry) => ({
      key: entry.key,
      label: entry.label,
      description: entry.description,
      cells: cellsFor(LEAGUE_TIERS, (tier) => features[tier].has(entry.key)),
    })),
  );
  return [...managed, ...own];
}

/**
 * A card's bullet points: the team plan its teams get, then the league tools.
 * A plan that includes everything the one before it has lists only the tools it adds.
 */
function highlightsFor(tier: PricingTier, buildsOnTier: PricingTier | null, tools: PricingRow[]): string[] {
  const added = tools.filter((row) => row.cells[tier] && !(buildsOnTier && row.cells[buildsOnTier]));
  return [`Your teams get ${PLAN_NAMES[tier]}`, ...added.map((row) => row.label)];
}

export function buildLeaguePricingModel(
  tierFeatures: TierFeatureMap,
  leagueFeatures: ReadonlySet<string>,
): LeaguePricingModel {
  // What a paid league plan gives: its tier's features and the ones every league plan adds.
  const features: TierFeatureMap = {
    ...tierFeatures,
    ...Object.fromEntries(LEAGUE_TIERS.map((tier) => [tier, new Set([...tierFeatures[tier], ...leagueFeatures])])),
  };
  const tools = leagueToolRows(features);

  const plans = LEAGUE_TIERS.map((tier, index): LeaguePlanCard => {
    const previous = index === 0 ? null : LEAGUE_TIERS[index - 1];
    const buildsOnTier = previous !== null && inheritsFrom(tier, previous, features) ? previous : null;
    return {
      tier,
      name: PLAN_NAMES[tier],
      tagline: TAGLINES[tier],
      base: priceFromCents(BILLING_PRICES.league.base[tier], 'base'),
      perTeam: priceFromCents(BILLING_PRICES.league.perTeam[tier]),
      buildsOn: buildsOnTier && PLAN_NAMES[buildsOnTier],
      highlights: highlightsFor(tier, buildsOnTier, tools),
      ctaLabel: 'Contact us',
      ctaHref: contactHref('organization', tier),
      featured: tier === SubscriptionTier.PRO,
    };
  });

  // The team sections of /pricing; its Leagues section is what "League tools" shows.
  const teamSections = buildPricingSections(features, LEAGUE_TIERS)
    .filter((section) => section.key !== 'league')
    .map((section) => (section.key === 'core' ? { ...section, title: 'What each team gets' } : section));

  return {
    plans,
    sections: [
      { key: 'league_tools', title: 'League tools', rows: tools },
      {
        key: 'every_league',
        title: 'Every league',
        rows: EVERY_LEAGUE.map((item) => ({ ...item, cells: cellsFor(LEAGUE_TIERS, () => true) })),
      },
      ...teamSections,
    ],
  };
}

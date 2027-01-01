import { z } from 'zod';
import { PLAN_NAMES } from '@baseball/shared';

/** Plans a visitor can ask about on /contact (the pricing page's buttons pass one). */
export const LEAD_PLAN_INTERESTS = [
  'free',
  'starter',
  'pro',
  'all_star',
  'league_starter',
  'league_pro',
  'league_all_star',
  'league',
  'other',
] as const;
export type LeadPlanInterest = (typeof LEAD_PLAN_INTERESTS)[number];

export const LEAD_PLAN_LABELS: Record<LeadPlanInterest, string> = {
  free: PLAN_NAMES.free,
  starter: PLAN_NAMES.starter,
  pro: PLAN_NAMES.pro,
  all_star: PLAN_NAMES.all_star,
  league_starter: `League ${PLAN_NAMES.starter}`,
  league_pro: `League ${PLAN_NAMES.pro}`,
  league_all_star: `League ${PLAN_NAMES.all_star}`,
  league: 'League or organization',
  other: 'Not sure yet',
};

export const LEAD_MESSAGE_MAX = 2000;

const trimmed = (max: number) => z.string().trim().min(1).max(max);
const optionalTrimmed = (max: number) =>
  z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.string().trim().max(max).optional(),
  );

/**
 * A lead from the home page form or /contact. `plan` and `message` come only
 * from /contact; `website` is a honeypot a person never fills.
 */
export const leadInputSchema = z.object({
  name: trimmed(120),
  email: z.string().trim().toLowerCase().email('Invalid email address').max(254),
  organization: trimmed(160),
  state: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, 'Pick a state'),
  plan: z.enum(LEAD_PLAN_INTERESTS).optional(),
  message: optionalTrimmed(LEAD_MESSAGE_MAX),
  website: z.string().optional(),
});
export type LeadInput = z.infer<typeof leadInputSchema>;

/** The plan a `?plan=` value names, else undefined. */
export function parseLeadPlan(value: unknown): LeadPlanInterest | undefined {
  return typeof value === 'string' && (LEAD_PLAN_INTERESTS as readonly string[]).includes(value)
    ? (value as LeadPlanInterest)
    : undefined;
}

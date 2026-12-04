import { z } from 'zod';
import { PLAN_STATUSES, PLAN_TIERS } from '../utils/subscription-plan';

const isoDate = z
  .string()
  .trim()
  .refine((value) => !Number.isNaN(Date.parse(value)), 'Enter a valid date.');

/** Billing fields a plan write may set; a key left out is left unchanged, null clears it. */
const planDetailsSchema = z.object({
  billingContactName: z.string().trim().max(200).nullable().optional(),
  billingContactEmail: z.string().trim().toLowerCase().email().nullable().optional(),
  trialStartsAt: isoDate.nullable().optional(),
  trialEndsAt: isoDate.nullable().optional(),
  startsAt: isoDate.nullable().optional(),
  endsAt: isoDate.nullable().optional(),
  monthlyPriceCents: z.number().int().min(0).nullable().optional(),
  notes: z.string().max(2000).nullable().optional(),
});

/** A platform admin setting a team's, league's or organization's plan (`setPlan`). */
export const setPlanInputSchema = z.object({
  entityType: z.enum(['team', 'league', 'organization']),
  entityId: z.string().uuid(),
  tier: z.enum(PLAN_TIERS),
  status: z.enum(PLAN_STATUSES),
  subscriptionId: z.string().uuid().optional(),
  /** Refuse instead of editing when the entity already has an open plan (Billing's New subscription). */
  createOnly: z.boolean().optional(),
  details: planDetailsSchema.optional(),
});
export type SetPlanInput = z.infer<typeof setPlanInputSchema>;

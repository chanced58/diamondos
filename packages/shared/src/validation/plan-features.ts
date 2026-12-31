import { z } from 'zod';
import { Feature, SubscriptionTier } from '../constants/tiers';
import { OVERRIDE_ENTITY_TYPES, SEARCH_ENTITY_TYPES } from '../constants/feature-catalog';

const featureSchema = z.nativeEnum(Feature);

export const entityRefSchema = z.object({
  entityType: z.enum(OVERRIDE_ENTITY_TYPES),
  entityId: z.string().uuid(),
});

export const setTierFeatureInputSchema = z.object({
  tier: z.nativeEnum(SubscriptionTier),
  feature: featureSchema,
  included: z.boolean(),
});

export const setFeatureOverrideInputSchema = entityRefSchema.extend({
  feature: featureSchema,
  state: z.enum(['follow', 'on', 'off']),
  note: z
    .string()
    .trim()
    .max(500)
    .optional()
    .transform((value) => (value ? value : undefined)),
  /** The override's version the editor showed. */
  expectedUpdatedAt: z.string().datetime({ offset: true }).optional(),
  /** The editor showed no override: refuse the write if one exists by now. */
  expectAbsent: z.boolean().optional(),
}).refine((input) => !(input.expectAbsent && input.expectedUpdatedAt), {
  message: 'Send either the version shown or that no override was shown, not both.',
  path: ['expectAbsent'],
});

export const searchCustomersInputSchema = z.object({
  query: z.string().trim().min(2).max(100),
  types: z.array(z.enum(SEARCH_ENTITY_TYPES)).default([...SEARCH_ENTITY_TYPES]),
  page: z.number().int().min(0).default(0),
});

export type SetTierFeatureInput = z.infer<typeof setTierFeatureInputSchema>;
export type SetFeatureOverrideInput = z.infer<typeof setFeatureOverrideInputSchema>;
export type SearchCustomersInput = z.infer<typeof searchCustomersInputSchema>;

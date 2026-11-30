import { z } from 'zod';
import { timeZoneSchema } from './league-games';

/** Contracts for a league's saved playing fields (parks and the fields within them). */

const uuid = z.string().uuid();

const fieldDetails = {
  name: z.string().trim().min(1).max(100),
  parkName: z.string().trim().min(1).max(100),
  address: z.string().trim().min(1).max(300),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  placeId: z.string().trim().min(1).max(500),
  browserTimeZone: timeZoneSchema,
  notes: z.string().trim().min(1).max(500),
};

export const createPlayingFieldInputSchema = z
  .object({
    leagueId: uuid,
    name: fieldDetails.name,
    parkName: fieldDetails.parkName.optional(),
    address: fieldDetails.address.optional(),
    latitude: fieldDetails.latitude.optional(),
    longitude: fieldDetails.longitude.optional(),
    placeId: fieldDetails.placeId.optional(),
    browserTimeZone: fieldDetails.browserTimeZone.optional(),
    notes: fieldDetails.notes.optional(),
  })
  .strict();
export type CreatePlayingFieldInput = z.infer<typeof createPlayingFieldInputSchema>;

/** Optional values can be sent as null to clear them. */
export const updatePlayingFieldInputSchema = z
  .object({
    leagueId: uuid,
    fieldId: uuid,
    name: fieldDetails.name.optional(),
    parkName: fieldDetails.parkName.nullable().optional(),
    address: fieldDetails.address.nullable().optional(),
    latitude: fieldDetails.latitude.nullable().optional(),
    longitude: fieldDetails.longitude.nullable().optional(),
    placeId: fieldDetails.placeId.nullable().optional(),
    browserTimeZone: fieldDetails.browserTimeZone.nullable().optional(),
    notes: fieldDetails.notes.nullable().optional(),
  })
  .strict();
export type UpdatePlayingFieldInput = z.infer<typeof updatePlayingFieldInputSchema>;

export const playingFieldIdInputSchema = z.object({ leagueId: uuid, fieldId: uuid }).strict();
export type PlayingFieldIdInput = z.infer<typeof playingFieldIdInputSchema>;

export const listPlayingFieldsInputSchema = z
  .object({ leagueId: uuid, includeInactive: z.boolean().optional() })
  .strict();
export type ListPlayingFieldsInput = z.infer<typeof listPlayingFieldsInputSchema>;

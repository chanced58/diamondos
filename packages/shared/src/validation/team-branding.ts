import { z } from 'zod';

/** Longest mascot name; the database holds the same limit (`teams_mascot_length`). */
export const TEAM_MASCOT_MAX_LENGTH = 40;

/** A mascot as typed: spaces and line breaks tidied, blank read as none (null). */
export const teamMascotSchema = z
  .string()
  .transform((value) => value.replace(/\s+/g, ' ').trim())
  .pipe(z.string().max(TEAM_MASCOT_MAX_LENGTH, `Keep the mascot to ${TEAM_MASCOT_MAX_LENGTH} characters or fewer.`))
  .transform((value) => value || null);

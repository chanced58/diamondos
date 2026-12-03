import { z } from 'zod';
import { BatsThrows } from '../types/player';
import { MAX_ROSTER_ENTRY_ROWS, isDigitsOnlyName } from '../utils/roster-entry';
import { rosterPlayerFieldsSchema } from './roster-admin';

const entryId = z.string().uuid();
const blankToNull = (value: unknown) => (value === '' || value === undefined ? null : value);

const notDigitsOnly = (name: string) => !isDigitsOnlyName(name);
const DIGITS_MESSAGE = 'Names need at least one letter, not just numbers.';
const entryNames = {
  firstName: rosterPlayerFieldsSchema.shape.firstName.refine(notDigitsOnly, DIGITS_MESSAGE),
  lastName: rosterPlayerFieldsSchema.shape.lastName.refine(notDigitsOnly, DIGITS_MESSAGE),
};

const teamPlayerEntrySchema = rosterPlayerFieldsSchema
  .pick({
    firstName: true,
    lastName: true,
    jerseyNumber: true,
    primaryPosition: true,
    bats: true,
    throws: true,
    graduationYear: true,
  })
  .extend({ id: entryId, ...entryNames });

/** Add many players to a real team at once (the web add-players screen). */
export const addRosterPlayersInputSchema = z
  .object({
    teamId: z.string().uuid(),
    players: z.array(teamPlayerEntrySchema).min(1).max(MAX_ROSTER_ENTRY_ROWS),
  })
  .superRefine((input, ctx) => {
    const ids = new Set<string>();
    const jerseys = new Set<number>();
    input.players.forEach((player, index) => {
      if (ids.has(player.id)) {
        ctx.addIssue({ code: 'custom', message: 'Each player needs its own id.', path: ['players', index, 'id'] });
      }
      ids.add(player.id);
      if (player.jerseyNumber === null) return;
      if (jerseys.has(player.jerseyNumber)) {
        ctx.addIssue({
          code: 'custom',
          message: `Jersey ${player.jerseyNumber} is used more than once.`,
          path: ['players', index, 'jerseyNumber'],
        });
      }
      jerseys.add(player.jerseyNumber);
    });
  });
export type AddRosterPlayersInput = z.input<typeof addRosterPlayersInputSchema>;

const opponentHand = z.preprocess(blankToNull, z.enum([BatsThrows.LEFT, BatsThrows.RIGHT]).nullable());

const opponentPlayerEntrySchema = rosterPlayerFieldsSchema
  .pick({ firstName: true, lastName: true, primaryPosition: true, bats: true })
  .extend({
    id: entryId,
    ...entryNames,
    jerseyNumber: z.preprocess(
      (value) => (typeof value === 'string' ? blankToNull(value.trim()) : blankToNull(value)),
      z.string().nullable(),
    ),
    throws: opponentHand,
  });

/** Add many players to an opponent team at once. Jerseys are free text and may repeat. */
export const addOpponentRosterPlayersInputSchema = z
  .object({
    opponentTeamId: z.string().uuid(),
    players: z.array(opponentPlayerEntrySchema).min(1).max(MAX_ROSTER_ENTRY_ROWS),
  })
  .superRefine((input, ctx) => {
    const ids = new Set<string>();
    input.players.forEach((player, index) => {
      if (ids.has(player.id)) {
        ctx.addIssue({ code: 'custom', message: 'Each player needs its own id.', path: ['players', index, 'id'] });
      }
      ids.add(player.id);
    });
  });
export type AddOpponentRosterPlayersInput = z.input<typeof addOpponentRosterPlayersInputSchema>;

import { z } from 'zod';

export const GAMECHANGER_MAX_FILE_BYTES = 1_000_000;

const uuid = z.string().uuid();

export const gameChangerPreviewInputSchema = z.object({
  teamId: uuid,
  gameId: uuid,
  fileName: z.string().min(1).max(200),
  fileText: z
    .string()
    .min(1)
    .max(GAMECHANGER_MAX_FILE_BYTES)
    .refine((text) => new TextEncoder().encode(text).length <= GAMECHANGER_MAX_FILE_BYTES, {
      message: 'The file is larger than 1 MB.',
    }),
});

export const gameChangerMatchDecisionSchema = z.discriminatedUnion('kind', [
  z.object({ line: z.number().int().min(3), kind: z.literal('existing'), playerId: uuid }),
  z.object({
    line: z.number().int().min(3),
    kind: z.literal('new'),
    newPlayerId: uuid,
    firstName: z.string().min(1).max(60),
    lastName: z.string().min(1).max(60),
    jerseyNumber: z.number().int().min(0).max(99).nullable(),
  }),
]);

export const gameChangerCommitInputSchema = gameChangerPreviewInputSchema
  .extend({
    expectedUpdatedAt: z.string().min(1),
    importId: uuid,
    decisions: z.array(gameChangerMatchDecisionSchema),
  })
  .superRefine((input, ctx) => {
    const lines = new Set<number>();
    const players = new Set<string>();
    const newPlayers = new Set<string>();
    // A new player's id must not be a player another row is matched to, or
    // two rows would be credited to one player.
    const matchedPlayers = new Set(
      input.decisions.flatMap((decision) => (decision.kind === 'existing' ? [decision.playerId] : [])),
    );
    input.decisions.forEach((decision, index) => {
      if (lines.has(decision.line)) {
        ctx.addIssue({ code: 'custom', message: 'Each row can have only one match.', path: ['decisions', index, 'line'] });
      }
      lines.add(decision.line);
      if (decision.kind === 'existing') {
        if (players.has(decision.playerId)) {
          ctx.addIssue({
            code: 'custom',
            message: "Two rows can't be matched to the same player.",
            path: ['decisions', index, 'playerId'],
          });
        }
        players.add(decision.playerId);
      } else {
        if (newPlayers.has(decision.newPlayerId) || matchedPlayers.has(decision.newPlayerId)) {
          ctx.addIssue({
            code: 'custom',
            message: 'Each new player needs its own id.',
            path: ['decisions', index, 'newPlayerId'],
          });
        }
        newPlayers.add(decision.newPlayerId);
      }
    });
  });

export const gameImportRemoveInputSchema = z.object({
  gameId: uuid,
  expectedUpdatedAt: z.string().min(1),
});

export type GameChangerPreviewInput = z.infer<typeof gameChangerPreviewInputSchema>;
export type GameChangerMatchDecision = z.infer<typeof gameChangerMatchDecisionSchema>;
export type GameChangerCommitInput = z.infer<typeof gameChangerCommitInputSchema>;
export type GameImportRemoveInput = z.infer<typeof gameImportRemoveInputSchema>;

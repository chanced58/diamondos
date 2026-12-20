import {
  GAMECHANGER_MAX_FILE_BYTES,
  gameChangerCommitInputSchema,
  gameChangerMatchDecisionSchema,
  gameChangerPreviewInputSchema,
  gameImportRemoveInputSchema,
} from '../gamechanger-import';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const preview = { teamId: id(1), gameId: id(2), fileName: 'game.csv', fileText: 'a,b' };
const commit = (decisions: unknown[]) => ({
  ...preview,
  expectedUpdatedAt: '2026-01-01T00:00:00Z',
  importId: id(3),
  decisions,
});
const existing = (line: number, n: number) => ({ line, kind: 'existing', playerId: id(n) });
const fresh = (line: number, n: number) => ({
  line,
  kind: 'new',
  newPlayerId: id(n),
  firstName: 'A',
  lastName: 'B',
  jerseyNumber: null,
});

describe('gameChangerPreviewInputSchema', () => {
  it('accepts a valid input', () => {
    expect(gameChangerPreviewInputSchema.safeParse(preview).success).toBe(true);
  });
  it('refuses empty and oversized files and bad names', () => {
    expect(gameChangerPreviewInputSchema.safeParse({ ...preview, fileText: '' }).success).toBe(false);
    expect(
      gameChangerPreviewInputSchema.safeParse({ ...preview, fileText: 'x'.repeat(GAMECHANGER_MAX_FILE_BYTES + 1) }).success,
    ).toBe(false);
    expect(gameChangerPreviewInputSchema.safeParse({ ...preview, fileName: '' }).success).toBe(false);
    expect(gameChangerPreviewInputSchema.safeParse({ ...preview, teamId: 'x' }).success).toBe(false);
  });
});

describe('byte limit and blank expectedUpdatedAt', () => {
  it('refuses multi-byte text under the character limit but over the byte limit', () => {
    const fileText = 'é'.repeat(600_000);
    expect(fileText.length).toBeLessThan(GAMECHANGER_MAX_FILE_BYTES);
    const result = gameChangerPreviewInputSchema.safeParse({ ...preview, fileText });
    expect(result.success).toBe(false);
    expect(JSON.stringify(result.error?.issues)).toContain('The file is larger than 1 MB.');
    expect(gameChangerCommitInputSchema.safeParse({ ...commit([]), fileText }).success).toBe(false);
  });
  it('refuses a blank expectedUpdatedAt on commit and remove', () => {
    expect(gameChangerCommitInputSchema.safeParse({ ...commit([]), expectedUpdatedAt: '' }).success).toBe(false);
    expect(gameImportRemoveInputSchema.safeParse({ gameId: id(1), expectedUpdatedAt: '' }).success).toBe(false);
  });
});

describe('gameChangerMatchDecisionSchema', () => {
  it('accepts both kinds', () => {
    expect(gameChangerMatchDecisionSchema.safeParse(existing(3, 4)).success).toBe(true);
    expect(gameChangerMatchDecisionSchema.safeParse({ ...fresh(3, 4), jerseyNumber: 99 }).success).toBe(true);
  });
  it('refuses a line below 3, bad jersey and blank names', () => {
    expect(gameChangerMatchDecisionSchema.safeParse(existing(2, 4)).success).toBe(false);
    expect(gameChangerMatchDecisionSchema.safeParse({ ...fresh(3, 4), jerseyNumber: 100 }).success).toBe(false);
    expect(gameChangerMatchDecisionSchema.safeParse({ ...fresh(3, 4), firstName: '' }).success).toBe(false);
    expect(gameChangerMatchDecisionSchema.safeParse({ line: 3, kind: 'other' }).success).toBe(false);
  });
});

describe('gameChangerCommitInputSchema', () => {
  it('accepts distinct decisions', () => {
    expect(gameChangerCommitInputSchema.safeParse(commit([existing(3, 4), fresh(4, 5)])).success).toBe(true);
  });
  it('refuses a repeated line', () => {
    expect(gameChangerCommitInputSchema.safeParse(commit([existing(3, 4), existing(3, 5)])).success).toBe(false);
  });
  it('refuses a repeated player with the message', () => {
    const result = gameChangerCommitInputSchema.safeParse(commit([existing(3, 4), existing(4, 4)]));
    expect(result.success).toBe(false);
    expect(JSON.stringify(result.error?.issues)).toContain("Two rows can't be matched to the same player.");
  });
  it('refuses a repeated new player id', () => {
    expect(gameChangerCommitInputSchema.safeParse(commit([fresh(3, 5), fresh(4, 5)])).success).toBe(false);
  });
  it("refuses a new player id that is another row's matched player, in either order", () => {
    for (const decisions of [[existing(3, 5), fresh(4, 5)], [fresh(3, 5), existing(4, 5)]]) {
      const result = gameChangerCommitInputSchema.safeParse(commit(decisions));
      expect(result.success).toBe(false);
      expect(result.error?.issues).toEqual([
        expect.objectContaining({ message: 'Each new player needs its own id.', path: ['decisions', decisions[0].kind === 'new' ? 0 : 1, 'newPlayerId'] }),
      ]);
    }
  });
});

describe('gameImportRemoveInputSchema', () => {
  it('needs a game id and expectedUpdatedAt', () => {
    expect(gameImportRemoveInputSchema.safeParse({ gameId: id(1), expectedUpdatedAt: 't' }).success).toBe(true);
    expect(gameImportRemoveInputSchema.safeParse({ gameId: id(1) }).success).toBe(false);
  });
});

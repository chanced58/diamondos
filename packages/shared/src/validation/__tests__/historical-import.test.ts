import { previewImportPlayersInputSchema, reconcileDecisionSchema } from '../historical-import';

describe('reconcileDecisionSchema', () => {
  it('accepts a create decision', () => {
    expect(
      reconcileDecisionSchema.safeParse({ action: 'create', externalPlayerId: 'syn:ada lovelace@comets' }).success,
    ).toBe(true);
  });

  it('still accepts history only from older clients', () => {
    expect(reconcileDecisionSchema.safeParse({ action: 'history_only', externalPlayerId: 'x' }).success).toBe(true);
  });
});

describe('previewImportPlayersInputSchema', () => {
  it('takes the preview input plus the confirmed team map', () => {
    const parsed = previewImportPlayersInputSchema.safeParse({
      batchId: '33333333-3333-4333-8333-333333333333',
      leagueId: '22222222-2222-4222-8222-222222222222',
      includedFiles: ['batting.csv'],
      mappings: {},
      seasonContext: { seasonYear: 2009, seasonLabel: 'Summer 2009' },
      teamMap: [
        { sourceTeamKey: 'comets', target: { kind: 'new_historical', name: 'Comets' }, confirmed: true },
      ],
    });
    expect(parsed.success).toBe(true);
  });
});

# Import Rate Columns Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the historical import accept ERA, OBP, SLG, OPS and OBA columns: ERA fills in a missing ER, and every rate is checked against the counts.

**Architecture:** The Home Team adapter gains five fields and carries the file's rates on `PublishedRates`. A new pure module infers each file's ERA innings basis and back-fills ER; `buildHistoricalImport` runs it per file before the row checks, which grow the new rate checks. The web service passes the league's `statInnings` as the fallback basis. Nothing new is stored.

**Tech Stack:** TypeScript, Jest (`@baseball/shared`, `apps/web`), Next.js client component for labels.

**Spec:** `docs/superpowers/specs/2026-12-05-import-rate-columns-design.md`

## Global Constraints

- No rate is persisted; no migration; `historical_player_game_stats` is untouched.
- Candidate ERA bases: the league's `statInnings` plus 7 and 9, deduplicated. A tie (including no usable rows) picks the league's `statInnings`.
- Back-filled ER = `Math.round(era × ipOuts / (3 × N))`.
- Tolerances: ERA ±0.011, OBP ±0.0015, SLG ±0.0015, OPS ±0.0025, OBA ±0.0015 (AVG ±0.0015 and WHIP ±0.011 stay).
- A check runs only when every count it needs is present (a missing column is missing, not zero).
- Default for every new `statInnings` / `eraInnings` parameter: `DEFAULT_STAT_INNINGS` from `packages/shared/src/constants/baseball.ts`.

## Review Focus

1. A pitcher with 0 IP or blank IP and an ERA ("0.00", "INF", "—") but no ER: no fill, one warning, no crash; `coerceDecimal("INF")` is undefined, so no ERA at all.
2. A file where some rows have ER and others leave it blank: the basis comes from the complete rows and only the blank ones are filled.
3. A file whose only complete rows have 0 ER (ERA 0.00 matches every basis): a tie, so the league's setting is used and the note says so.
4. A league whose `statInnings` is neither 7 nor 9 (e.g. 6): it is a candidate and wins ties.
5. A file that maps ER but has no ERA column: no ERA note and behavior identical to today.

---

### Task 1: Adapter fields for the rate columns

**Files:**
- Modify: `packages/shared/src/integrations/historical/types.ts:94-102` (`PublishedRates`)
- Modify: `packages/shared/src/integrations/historical/home-team-adapter.ts` (header comment lines 13-16, `BATTING_ALIASES`, `PITCHING_ONLY_ALIASES`, `normalizePlayerStat`)
- Modify: `apps/web/src/app/(app)/league/admin/import/ImportWizardClient.tsx:105-127` (`FIELD_LABELS`)
- Test: `packages/shared/src/integrations/historical/__tests__/home-team-adapter.test.ts`

**Interfaces:**
- Produces: `PublishedRates { avg?; whip?; era?; obp?; slg?; ops?; oba? }` (all `number`). Mapping field names `rate_era`, `check_obp`, `check_slg`, `check_ops`, `check_oba`.

- [ ] **Step 1: Update the mapping-proposal tests (they fail today)**

In `homeTeamAdapter mapping proposals`, the full-mapping expectations gain: batting `OBP: 'check_obp'`, `SLG: 'check_slg'`, `OPS: 'check_ops'`; pitching `OBA: 'check_oba'`, `ERA: 'rate_era'`. Add to `homeTeamAdapter.normalizePlayerStat`:

```ts
it('carries the file\'s OBP, SLG, OPS, OBA and ERA as published rates', () => {
  // Ada's batting row: .556 / .600 / 1.156; her pitching row: OBA .240, ERA 8.53
  expect(battingRow.published).toEqual({ avg: 0.444, obp: 0.556, slg: 0.6, ops: 1.156 });
  expect(pitchingRow.published).toEqual({ whip: 1.89, oba: 0.24, era: 8.53 });
});
it('offers the rate fields in the player-stat field list', () => {
  expect(homeTeamAdapter.fieldOptions('player_stats')).toEqual(
    expect.arrayContaining(['rate_era', 'check_obp', 'check_slg', 'check_ops', 'check_oba']),
  );
});
```

(Build `battingRow` / `pitchingRow` the way the neighbouring tests in that `describe` do.)

- [ ] **Step 2: Run and see them fail**

Run: `pnpm --filter @baseball/shared test -- home-team-adapter`
Expected: FAIL (mappings lack the new fields; `published` lacks the new keys).

- [ ] **Step 3: Implement**

Aliases: `check_obp: ['obp']`, `check_slg: ['slg']`, `check_ops: ['ops']` in `BATTING_ALIASES`; `check_oba: ['oba', 'baa', 'oppavg']` and `rate_era: ['era']` in `PITCHING_ONLY_ALIASES` (check what `normalizeHeader` makes of "Opp Avg" and use that form). In `normalizePlayerStat`, read each with `coerceDecimal` into `published` as AVG and WHIP are. Update the header comment: rates map to check fields; ERA also fills in a missing ER. Update the `PublishedRates` doc comment the same way. Wizard labels: `rate_era: 'ERA (fills in ER when missing, else checked)'`, `check_obp: 'OBP (checked, not stored)'`, likewise SLG, OPS, `check_oba: 'Opponent AVG (checked, not stored)'`.

- [ ] **Step 4: Run and see them pass**

Run: `pnpm --filter @baseball/shared test -- home-team-adapter`
Expected: PASS. `pnpm --filter @baseball/shared test -- player-stat-import` still passes too: nothing reads the new rates yet.

- [ ] **Step 5: Commit**

```bash
git add packages/shared/src/integrations/historical apps/web/src/app/\(app\)/league/admin/import/ImportWizardClient.tsx
git commit -m "feat(import): map ERA, OBP, SLG, OPS and OBA columns instead of dropping them"
```

---

### Task 2: OBP, SLG, OPS and OBA checks on each row

**Files:**
- Modify: `packages/shared/src/integrations/historical/player-stat-import.ts:104-146` (`checkPlayerStatRow`, tolerance constants)
- Test: `packages/shared/src/integrations/historical/__tests__/player-stat-import.test.ts` (`describe('checkPlayerStatRow')`)

**Interfaces:**
- Consumes: `PublishedRates` from Task 1.
- Produces: `checkPlayerStatRow(row: NormalizedPlayerGameStatRow): string[]` with the four new checks (Task 3 adds ERA and its second parameter).

- [ ] **Step 1: Write the failing tests**

```ts
it('accepts consistent OBP, SLG, OPS and OBA', () => {
  expect(checkPlayerStatRow({
    ...base,
    batting: { ab: 45, h: 20, '2b': 0, '3b': 2, hr: 1, bb: 17, hbp: 3, sf: 7 },
    pitching: { ipOuts: 19, h: 6, bb: 6, hbp: 2, bf: 33, r: 8, er: 6 },
    published: { obp: 0.556, slg: 0.6, ops: 1.156, oba: 0.24 },
  })).toEqual([]);
});

it('flags rates that disagree with the counts', () => {
  expect(checkPlayerStatRow({
    ...base,
    batting: { ab: 45, h: 20, '2b': 0, '3b': 2, hr: 1, bb: 17, hbp: 3, sf: 7 },
    pitching: { ipOuts: 19, h: 6, bb: 6, hbp: 2, bf: 33, r: 8, er: 6 },
    published: { obp: 0.5, slg: 0.5, ops: 1.0, oba: 0.3 },
  })).toEqual([
    "the file's OBP 0.500 doesn't match (H+BB+HBP)/(AB+BB+HBP+SF) 0.556",
    "the file's SLG 0.500 doesn't match TB/AB 0.600",
    "the file's OPS 1.000 doesn't match OBP+SLG 1.156",
    "the file's OBA 0.300 doesn't match H/(BF−BB−HBP) 0.240",
  ]);
});

it('skips a rate check when a count it needs is missing', () => {
  expect(checkPlayerStatRow({
    ...base,
    batting: { ab: 45, h: 20, bb: 17 },          // no HBP, SF, 2B…
    pitching: { ipOuts: 19, h: 6 },               // no BF, BB, HBP
    published: { obp: 0.1, slg: 0.1, ops: 0.1, oba: 0.9 },
  })).toEqual([]);
});
```

Ordering in the output: existing batting checks, AVG, OBP, SLG, OPS; then existing pitching checks, WHIP, OBA (Task 3 puts ERA between WHIP and OBA).

- [ ] **Step 2: Run and see them fail**

Run: `pnpm --filter @baseball/shared test -- player-stat-import -t checkPlayerStatRow`
Expected: FAIL (no new messages).

- [ ] **Step 3: Implement**

Add `OBP_TOLERANCE = 0.0015`, `SLG_TOLERANCE = 0.0015`, `OPS_TOLERANCE = 0.0025`, `OBA_TOLERANCE = 0.0015`. TB = H + 2B + 2·3B + 3·HR. OPS uses the computed OBP and SLG, so it needs every count of both. OBA needs `h`, `bf`, `bb`, `hbp` and a positive denominator. Skip any check whose denominator is 0. Rates format with `toFixed(3)`.

- [ ] **Step 4: Run and see them pass**

Run: `pnpm --filter @baseball/shared test -- player-stat-import`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/shared/src/integrations/historical
git commit -m "feat(import): check OBP, SLG, OPS and OBA against each row's counts"
```

---

### Task 3: ERA check, basis and earned-run back-fill

**Files:**
- Create: `packages/shared/src/integrations/historical/era-basis.ts`
- Modify: `packages/shared/src/integrations/historical/player-stat-import.ts:246-394` (`buildHistoricalImport`)
- Modify: `packages/shared/src/integrations/historical/index.ts` (export the new module if the folder's index re-exports its siblings)
- Test: create `packages/shared/src/integrations/historical/__tests__/era-basis.test.ts`; extend `player-stat-import.test.ts`

**Interfaces:**
- Consumes: `checkPlayerStatRow(row)` from Task 2; `PublishedRates.era` from Task 1.
- Produces:
  - `checkPlayerStatRow(row: NormalizedPlayerGameStatRow, eraInnings: number = DEFAULT_STAT_INNINGS): string[]`
  - `inferEraInnings(rows: NormalizedPlayerGameStatRow[], fallback: number): { innings: number; inferred: boolean }`
  - `fillEarnedRunsFromEra(row: NormalizedPlayerGameStatRow, innings: number): { row: NormalizedPlayerGameStatRow; filled: boolean; problem: string | null }`
  - `buildHistoricalImport(adapter, files, mappings, season, statInnings: number = DEFAULT_STAT_INNINGS): HistoricalImportBuild`

- [ ] **Step 0: Add the ERA check to `checkPlayerStatRow`** (test first, in `describe('checkPlayerStatRow')`)

```ts
it('checks ERA at the innings basis it is given', () => {
  const pitcher = { ...base, pitching: { ipOuts: 19, r: 8, er: 6 }, published: { era: 8.53 } };
  expect(checkPlayerStatRow(pitcher, 9)).toEqual([]);
  expect(checkPlayerStatRow(pitcher, 7)).toEqual(["the file's ERA 8.53 doesn't match ER×7/IP 6.63"]);
  expect(checkPlayerStatRow({ ...pitcher, pitching: { ipOuts: 19 } }, 7)).toEqual([]); // no ER: no check
});
```

Run `pnpm --filter @baseball/shared test -- player-stat-import -t checkPlayerStatRow` (FAIL), then add `ERA_TOLERANCE = 0.011` and the check (`er × eraInnings × 3 / ipOuts`, needs `er` and `ipOuts > 0`, `toFixed(2)`, placed after WHIP and before OBA), defaulting `eraInnings` to `DEFAULT_STAT_INNINGS` from `../../constants/baseball`, and run it again (PASS). Don't commit yet: the build still calls it without a basis, so the "clean file" test fails until Step 7.

- [ ] **Step 1: Write the failing `era-basis` tests**

```ts
// row(er, ipOuts, era) builds a minimal NormalizedPlayerGameStatRow with pitching + published.era
describe('inferEraInnings', () => {
  it('reads a per-9 file as per 9 in a seven-inning league', () => {
    expect(inferEraInnings([row(6, 19, 8.53)], 7)).toEqual({ innings: 9, inferred: true });
  });
  it('reads a per-7 file as per 7 in a nine-inning league', () => {
    expect(inferEraInnings([row(6, 19, 6.63)], 9)).toEqual({ innings: 7, inferred: true });
  });
  it('falls back to the league when only zero-ER rows can be compared', () => {
    expect(inferEraInnings([row(0, 9, 0)], 6)).toEqual({ innings: 6, inferred: false });
  });
  it('falls back to the league when no row has ER, IP and ERA', () => {
    expect(inferEraInnings([row(undefined, 19, 8.53)], 7)).toEqual({ innings: 7, inferred: false });
  });
  it('considers a league setting that is neither 7 nor 9', () => {
    // 6 ER over 19 outs per 6 = 5.68
    expect(inferEraInnings([row(6, 19, 5.68)], 6)).toEqual({ innings: 6, inferred: true });
  });
});

describe('fillEarnedRunsFromEra', () => {
  it('fills ER from ERA and IP and drops the consumed ERA', () => {
    const { row: filled, filled: did, problem } = fillEarnedRunsFromEra(row(undefined, 19, 8.53), 9);
    expect(did).toBe(true);
    expect(problem).toBeNull();
    expect(filled.pitching?.er).toBe(6);
    expect(filled.published?.era).toBeUndefined();
  });
  it('leaves a row with ER alone', () => {
    const r = row(6, 19, 8.53);
    expect(fillEarnedRunsFromEra(r, 9)).toEqual({ row: r, filled: false, problem: null });
  });
  it('warns, and fills nothing, without innings pitched', () => {
    expect(fillEarnedRunsFromEra(row(undefined, 0, 0), 9)).toMatchObject({
      filled: false,
      problem: "ERA 0.00 can't fill in earned runs without innings pitched",
    });
    expect(fillEarnedRunsFromEra(row(undefined, undefined, 4.5), 9).problem).toBe(
      "ERA 4.50 can't fill in earned runs without innings pitched",
    );
  });
  it('fills but warns when ERA does not come to a whole number of earned runs', () => {
    // 8.53 over 19 outs per 7 = 7.72 ER
    expect(fillEarnedRunsFromEra(row(undefined, 19, 8.53), 7)).toMatchObject({
      filled: true,
      problem: "ERA 8.53 over 6.1 innings doesn't come to a whole number of earned runs at 7 innings a game",
    });
  });
});
```

- [ ] **Step 2: Run and see them fail**

Run: `pnpm --filter @baseball/shared test -- era-basis`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement `era-basis.ts`**

`inferEraInnings`: candidates = unique `[fallback, 7, 9]`; a row counts when it has `pitching.er`, `pitching.ipOuts > 0` and `published.era`; for each candidate count rows within `ERA_TOLERANCE` (export the constant from `player-stat-import.ts` or move it here and import it there — keep one definition). Pick the strictly highest count; any tie with the top count, or zero usable rows, returns `{ innings: fallback, inferred: false }`. `inferred` is true only when the winner is unique.
`fillEarnedRunsFromEra`: does nothing unless `published.era` is set and `pitching?.er` is undefined. Without `ipOuts > 0`: no fill, the "without innings pitched" problem. Otherwise raw = `era × ipOuts / (3 × innings)`, set `er = Math.round(raw)`, remove `era` from `published` (drop `published` if empty), and give the "whole number" problem when `Math.abs(raw - Math.round(raw)) > 0.2`. Innings in messages use `formatInningsPitched` from `../../utils/pitching-stats` (19 outs → "6.1"). Never mutate the input row.

- [ ] **Step 4: Run and see them pass**

Run: `pnpm --filter @baseball/shared test -- era-basis`
Expected: PASS.

- [ ] **Step 5: Write the failing build tests** (in `player-stat-import.test.ts`; give the local `build` helper an optional `statInnings` argument passed through)

```ts
it('reads the Home Team Online ERA as per 9 and says so', () => {
  const { issues } = build(BOTH);
  expect(issues).toContainEqual(expect.objectContaining({
    fileName: 'pitching.csv', line: null, severity: 'note',
    message: "ERA in pitching.csv is read as per 9 innings, which matches the file's earned runs and innings.",
  }));
});

it("fills in a pitcher's earned runs from ERA when ER isn't mapped", () => {
  const { playerLines, issues } = build(BOTH, (m) => { delete m['pitching.csv'].ER; }, 9);
  expect(playerLines.find((l) => l.playerName === 'Ada Lovelace')?.pitching?.er).toBe(6);
  expect(issues.map((i) => i.message)).toEqual(expect.arrayContaining([
    "ERA in pitching.csv is read as per 9 innings, the league's setting; the file has no earned runs to check it against.",
    'Earned runs for 1 pitcher in pitching.csv were worked out from ERA.',
  ]));
});

it('says nothing about ERA when the file has no ERA column', () => {
  const { issues } = build(BOTH, (m) => { delete m['pitching.csv'].ERA; });
  expect(issues.some((i) => i.message.includes('ERA'))).toBe(false);
});
```

Also update `'reports a clean file with notes only'`: its `toEqual` list gains the per-9 note above after Grace Hopper's note.

- [ ] **Step 6: Run and see them fail**

Run: `pnpm --filter @baseball/shared test -- player-stat-import`
Expected: FAIL (no ERA notes; ER not filled).

- [ ] **Step 7: Wire it into `buildHistoricalImport`**

For each `player_stats` file: normalize every row first (keep the `null` results and their indices so the "no player name" notes and line numbers are unchanged), call `inferEraInnings(nonNullRows, statInnings)`, then run the existing per-row loop on `fillEarnedRunsFromEra(row, basis.innings).row`, pushing a fill `problem` as a row warning in the existing `${playerName}: ${problem}.` form, and calling `checkPlayerStatRow(row, basis.innings)`. When any row of the file had `published.era`, push the whole-file basis note (`line: null`, `playerName: null`, `severity: 'note'`) before the file's row issues; when any row was filled, push `Earned runs for ${n} pitcher${n === 1 ? '' : 's'} in ${file} were worked out from ERA.` after them. Messages exactly as in the tests.

- [ ] **Step 8: Run and see them pass**

Run: `pnpm --filter @baseball/shared test -- historical`
Expected: PASS (all historical-import suites).

- [ ] **Step 9: Commit**

```bash
git add packages/shared/src/integrations/historical
git commit -m "feat(import): fill in earned runs from ERA, reading the file's innings basis"
```

---

### Task 4: League innings in the service, docs

**Files:**
- Modify: `apps/web/src/lib/services/historical-import/historical-import.ts:228-253` (`buildFromBatch`)
- Modify: `CLAUDE.md` (glossary **HistoricalImport**: one sentence after the sentence about classifying files)
- Test: `apps/web/src/lib/services/historical-import/__tests__/historical-import.test.ts` (`describe('previewHistoricalImport')`)

**Interfaces:**
- Consumes: `buildHistoricalImport(…, statInnings)` from Task 3; `loadLeagueStatInnings(db, leagueId): Promise<number>` from `apps/web/src/lib/stats/stat-innings.ts` (throws on a read error).

- [ ] **Step 1: Write the failing tests**

```ts
it("reads ERA by the league's stat innings when the file has no earned runs", async () => {
  const results = leagueResults();
  const { db } = importDb({
    ...results,
    'leagues.select': { data: { id: LEAGUE_ID, name: 'Valley MSBL', setup_completed_at: '2026-01-01T00:00:00Z',
      scoring_settings: { gameLength: { statInnings: 9 } } } },
  });
  const mappings = mappingsFor();
  delete (mappings['pitching.csv'] as Record<string, string>).ER;
  (mappings['pitching.csv'] as Record<string, string>).ERA = 'rate_era';
  const result = await previewHistoricalImport(db, ACTOR, { batchId: BATCH_ID, leagueId: LEAGUE_ID, ...MAPPED, mappings, seasonContext: SEASON });
  expect(result.ok && result.data.issues.map((i) => i.message)).toEqual(expect.arrayContaining([
    "ERA in pitching.csv is read as per 9 innings, the league's setting; the file has no earned runs to check it against.",
  ]));
});

it('fails the preview when the league settings cannot be read', async () => {
  // 'leagues.select' answers the authorize read, then errors on the settings read
});
```

For the second test, make `'leagues.select'` an array or a function so the first read (authorize) succeeds and the settings read returns `{ error: new Error('boom') }`; expect `{ ok: false, code: 'failed' }`. Check how `fakeDb` consumes an array of results before choosing.

- [ ] **Step 2: Run and see them fail**

Run: `pnpm --filter web test -- historical-import`
Expected: FAIL (note says per 7 / preview succeeds).

- [ ] **Step 3: Implement**

In `buildFromBatch`, after the files parse, `await loadLeagueStatInnings(db, batch.league_id)` inside try/catch: on error `console.error('[historical-import] stat innings read failed batch=…', err)` and `return serviceError('failed', GENERIC_FAILURE)`. Pass the value as `buildHistoricalImport`'s fifth argument. Preview, players preview and commit all go through `buildFromBatch`, so they read ERA the same way.

Add to CLAUDE.md's **HistoricalImport** entry: "Rate columns map to fields too: AVG, WHIP, OBP, SLG, OPS and OBA are checked against the counts, and ERA fills in a missing ER (`fillEarnedRunsFromEra`, `era-basis.ts`) at the innings basis the file's own ER, IP and ERA rows show (7, 9 or the league's `statInnings`, which wins ties and is used when no row can tell); rates are never stored."

- [ ] **Step 4: Run everything**

Run: `pnpm --filter web test -- historical-import && pnpm --filter @baseball/shared test && pnpm type-check && pnpm lint`
Expected: all PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/lib/services/historical-import CLAUDE.md
git commit -m "feat(import): read ERA by the league's stat innings when a file can't tell"
```

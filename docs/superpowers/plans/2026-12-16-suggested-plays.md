# Suggested Plays Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Speed up live scoring on mobile. Batted outs are entered in the field pop-up with the kind of out pre-selected and suggested fielding sequences that record in one tap. Runner outs use the same layout in their own sheet. One Advance button per runner replaces Steal, Wild pitch and Passed ball.

**Architecture:** Pure suggestion rules live in `@baseball/shared` (`rules/fielding-suggestions.ts`, `likeliestOutKind` in `rules/batted-ball.ts`). Mobile gets one presentational `PlayEntryPanel`, which shows the sequence, kind chips, suggestions and fielder grid. It is embedded in `FieldLocationModal` for batted outs and wrapped by `PlaySequenceSheet` everywhere else. A new `AdvanceSheet` is owned by `score.tsx` and opened from the On Base panel and from the diamond. Every event type and payload shape stays as it is today. The one new payload use is `errorBy` on a `BASERUNNER_ADVANCE` with reason `error`, which the type already allows.

**Tech Stack:** TypeScript, React Native (Expo SDK 57, NativeWind), jest + @testing-library/react-native, pnpm/Turborepo.

**Spec:** `docs/superpowers/specs/2026-12-16-suggested-plays-design.md`

## Global Constraints

- Mobile only. The web scorer is unchanged, but the rules sit in `@baseball/shared` so the web can adopt them later.
- Events and payloads are recorded exactly as today: the same `EventType`s, `outType`, `trajectory`, `fieldingSequence` and spray keys. `game_events` is append-only.
- A suggested play records in one tap. A hand-built sequence ends with **Record**.
- The kind-of-out chips are Ground · Fly · Line · Pop · Other. `Other` maps to `outType: 'other'` (no trajectory), as today's list does.
- The sacrifice question still appears only when `sacEligibilityForTrajectory` allows it. A sacrifice is never possible with 2 outs.
- A steal is always exactly one base, and "Went farther?" is never offered after one.
- Scorer files are in the mobile `no-raw-colors` exclusion (`src/features/scoring/`). The exceptions are `GuestPlayerModal` and `BaserunnerDisplay`, which follow their theme scope, so any new color there must use themed classes.
- Every modal opens through `AppModal` (`src/navigation/`). A test keeps files off react-native's `Modal`.
- Scrollables inside the Light scorer set `indicatorStyle="black"`.
- Conventional Commits, and commit after each task. Run CodeRabbit after the feature (CLAUDE.md).

## Review Focus

1. **The scorer changes the fielder on the diagram after a ground ball was placed.** The sequence must restart from the new fielder and the suggestions must follow it (Task 4 test `should restart the sequence when another fielder is chosen`).
2. **Hit location is off.** A batted out must still record its kind and any sequence the scorer tapped. Today no sequence is recorded at all, so `battedBallPayloadFields(null, seq)` must carry `fieldingSequence` alone (Task 5 tests).
3. **Skip in the field pop-up on an Out.** The play continues to the sheet without the diagram, never records an out with no kind, and writes no spray keys (Task 5 test `should open the sheet without a diagram after Skip`).
4. **Went farther? when bases ahead are occupied.** It must never offer a base a runner ahead holds, nor Home past a runner on 3rd (Task 7 `farther-bases` tests).
5. **An untouched, guessed first fielder on a runner thrown out on a hit.** It must still record no sequence, as today. Tapping a suggestion counts as confirming it (Task 6 test).

---

### Task 1: Shared suggestion rules

**Files:**
- Create: `packages/shared/src/rules/fielding-suggestions.ts`
- Modify: `packages/shared/src/rules/batted-ball.ts` (add `likeliestOutKind`)
- Modify: `packages/shared/src/rules/index.ts` (export the new module)
- Test: `packages/shared/src/rules/__tests__/fielding-suggestions.test.ts`, `packages/shared/src/rules/__tests__/batted-ball.test.ts`

**Interfaces:**
- Produces:
  - `type OutKind = 'groundout' | 'flyout' | 'lineout' | 'popout'`
  - `type FieldingSuggestionInput =`
    `| { play: 'out'; outKind: OutKind | null; firstFielder: number | null }`
    `| { play: 'sac_fly' | 'sac_bunt' | 'double_play'; firstFielder: number | null }`
    `| { play: 'triple_play' }`
    `| { play: 'runner_thrown_out'; fromBase: 1 | 2 | 3; firstFielder: number | null }`
    `| { play: 'caught_stealing' | 'runner_out'; fromBase: 1 | 2 | 3 }`
  - `suggestFieldingSequences(input: FieldingSuggestionInput): number[][]`, ranked with at most 3 entries and no duplicates.
  - `fieldingSequenceLabel(sequence: readonly number[], outKind?: OutKind | null): string`
  - `likeliestOutKind(sprayX: number, sprayY: number): OutKind` (in `batted-ball.ts`)

- [ ] **Step 1: Write the failing tests** (`fielding-suggestions.test.ts`)

```ts
describe('suggestFieldingSequences', () => {
  it('should suggest the throw to first on a groundout', () => {
    expect(suggestFieldingSequences({ play: 'out', outKind: 'groundout', firstFielder: 6 })).toEqual([[6, 3]]);
    expect(suggestFieldingSequences({ play: 'out', outKind: 'groundout', firstFielder: 1 })).toEqual([[1, 3]]);
  });
  it('should suggest unassisted then 3-1 for a first baseman groundout', () => {
    expect(suggestFieldingSequences({ play: 'out', outKind: 'groundout', firstFielder: 3 })).toEqual([[3], [3, 1]]);
  });
  it('should suggest the catch for fly, line and pop outs', () => {
    for (const outKind of ['flyout', 'lineout', 'popout'] as const) {
      expect(suggestFieldingSequences({ play: 'out', outKind, firstFielder: 8 })).toEqual([[8]]);
    }
  });
  it('should suggest nothing for an out without a fielder or a kind', () => {
    expect(suggestFieldingSequences({ play: 'out', outKind: 'groundout', firstFielder: null })).toEqual([]);
    expect(suggestFieldingSequences({ play: 'out', outKind: null, firstFielder: 6 })).toEqual([]);
  });
  it('should suggest the bunt plays, led by the fielder', () => {
    expect(suggestFieldingSequences({ play: 'sac_bunt', firstFielder: 1 })).toEqual([[1, 3]]);
    expect(suggestFieldingSequences({ play: 'sac_bunt', firstFielder: 3 })).toEqual([[3, 4], [3]]);
    expect(suggestFieldingSequences({ play: 'sac_bunt', firstFielder: null })).toEqual([[1, 3], [2, 3], [5, 3]]);
  });
  it('should suggest the catch on a sac fly', () => {
    expect(suggestFieldingSequences({ play: 'sac_fly', firstFielder: 9 })).toEqual([[9]]);
  });
  it('should suggest the standard ground-ball double play for the first fielder', () => {
    expect(suggestFieldingSequences({ play: 'double_play', firstFielder: 6 })).toEqual([[6, 4, 3]]);
    expect(suggestFieldingSequences({ play: 'double_play', firstFielder: 4 })).toEqual([[4, 6, 3]]);
    expect(suggestFieldingSequences({ play: 'double_play', firstFielder: 5 })).toEqual([[5, 4, 3]]);
    expect(suggestFieldingSequences({ play: 'double_play', firstFielder: 1 })).toEqual([[1, 6, 3]]);
    expect(suggestFieldingSequences({ play: 'double_play', firstFielder: 3 })).toEqual([[3, 6, 3]]);
    expect(suggestFieldingSequences({ play: 'double_play', firstFielder: null })).toEqual([[6, 4, 3], [4, 6, 3], [5, 4, 3]]);
  });
  it('should suggest nothing for a triple play', () => {
    expect(suggestFieldingSequences({ play: 'triple_play' })).toEqual([]);
  });
  it('should suggest the direct throw and the relay for a runner thrown out on a hit', () => {
    // From 2nd or 3rd the out is at home; from 1st, at 3rd. Cutoff: SS for LF/CF, 2B for RF.
    expect(suggestFieldingSequences({ play: 'runner_thrown_out', fromBase: 2, firstFielder: 7 })).toEqual([[7, 2], [7, 6, 2]]);
    expect(suggestFieldingSequences({ play: 'runner_thrown_out', fromBase: 1, firstFielder: 9 })).toEqual([[9, 5], [9, 4, 5]]);
    expect(suggestFieldingSequences({ play: 'runner_thrown_out', fromBase: 2, firstFielder: null })).toEqual([]);
  });
  it('should suggest the caught-stealing plays for the base being stolen', () => {
    expect(suggestFieldingSequences({ play: 'caught_stealing', fromBase: 1 })).toEqual([[2, 4], [2, 6]]);
    expect(suggestFieldingSequences({ play: 'caught_stealing', fromBase: 2 })).toEqual([[2, 5], [2, 6]]);
    expect(suggestFieldingSequences({ play: 'caught_stealing', fromBase: 3 })).toEqual([[2], [1, 2]]);
    expect(suggestFieldingSequences({ play: 'runner_out', fromBase: 1 })).toEqual([[2, 4], [2, 6]]);
  });
});

describe('fieldingSequenceLabel', () => {
  it('should write single-fielder outs in scorebook notation', () => {
    expect(fieldingSequenceLabel([3], 'groundout')).toBe('3U');
    expect(fieldingSequenceLabel([8], 'flyout')).toBe('F8');
    expect(fieldingSequenceLabel([6], 'lineout')).toBe('L6');
    expect(fieldingSequenceLabel([4], 'popout')).toBe('P4');
    expect(fieldingSequenceLabel([2])).toBe('2');
  });
  it('should hyphenate a sequence with throws', () => {
    expect(fieldingSequenceLabel([6, 4, 3], 'groundout')).toBe('6-4-3');
  });
});
```

Add to `batted-ball.test.ts`:

```ts
describe('likeliestOutKind', () => {
  it('should call a ball at an outfielder a flyout', () => {
    for (const p of [7, 8, 9]) {
      const { sprayX, sprayY } = FIELDER_SPRAY_POSITIONS[p];
      expect(likeliestOutKind(sprayX, sprayY)).toBe('flyout');
    }
  });
  it('should call a ball at an infielder or the pitcher a groundout', () => {
    for (const p of [1, 3, 4, 5, 6]) {
      const { sprayX, sprayY } = FIELDER_SPRAY_POSITIONS[p];
      expect(likeliestOutKind(sprayX, sprayY)).toBe('groundout');
    }
  });
  it('should call a ball near home or in foul ground a popout', () => {
    expect(likeliestOutKind(0.5, 0.02)).toBe('popout');
    expect(likeliestOutKind(0.05, 0.3)).toBe('popout');
  });
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `pnpm --filter @baseball/shared test -- fielding-suggestions batted-ball`
Expected: FAIL, `suggestFieldingSequences` / `likeliestOutKind` is not exported.

- [ ] **Step 3: Implement**

- `fielding-suggestions.ts` follows the table in the tests. Runner thrown out on a hit: the target base fielder is 2 when `fromBase` is 2 or 3, and 5 when `fromBase` is 1. The relay cutoff is 6 for fielders 7 and 8, and 4 for fielder 9. An infielder (1–6) gets the direct throw only. `fieldingSequenceLabel` uses `formatFieldingSequence` from `constants/baseball.ts` for two or more fielders.
- `likeliestOutKind`:
  - **Foul ground**, when `Math.abs(sprayX - 0.5) > sprayY`, is `popout`.
  - Otherwise, with `depth = Math.hypot(sprayX - 0.5, sprayY)`: `depth < 0.15` is `popout`, `depth >= 0.7` is `flyout`, and anything else is `groundout`.

- [ ] **Step 4: Run to verify they pass**

Run: `pnpm --filter @baseball/shared test -- fielding-suggestions batted-ball`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add packages/shared/src/rules
git commit -m "feat(shared): suggest fielding sequences and the likeliest kind of out"
```

---

### Task 2: Errors on a runner's advance count, and read in the play feed

**Files:**
- Modify: `packages/shared/src/utils/fielding-stats.ts` (event loop, beside the `FIELD_ERROR` branch)
- Modify: `packages/shared/src/utils/format-event.ts:139-144` (`BASERUNNER_ADVANCE`)
- Test: `packages/shared/src/utils/__tests__/fielding-stats.test.ts`, `packages/shared/src/utils/__tests__/format-event.test.ts`

**Interfaces:**
- Consumes: `BaserunnerMovePayload.reason`, `.errorBy` (existing type).
- Produces: no new exports.

- [ ] **Step 1: Write the failing tests**

```ts
// fielding-stats.test.ts, in the FIELD_ERROR describe's style
it('charges errorBy on a runner advance on an error', () => {
  const events: Evt[] = [
    e(EventType.BASERUNNER_ADVANCE, { runnerId: 'r1', fromBase: 1, toBase: 2, reason: 'error', errorBy: 6 }, true),
  ];
  const stats = deriveFieldingStats(events as any, players, ctxMap());
  expect(stats.get('p-ss')!.errors).toBe(1);
});
it('charges no error on a wild-pitch advance', () => {
  const events: Evt[] = [
    e(EventType.BASERUNNER_ADVANCE, { runnerId: 'r1', fromBase: 1, toBase: 2, reason: 'wild_pitch' }, true),
  ];
  const stats = deriveFieldingStats(events as any, players, ctxMap());
  expect(stats.get('p-ss')?.errors ?? 0).toBe(0);
});

// format-event.test.ts
it('names the error on a runner advance on an error', () => {
  expect(formatEventDescription({ eventType: EventType.BASERUNNER_ADVANCE,
    payload: { runnerId: 'alice', fromBase: 2, toBase: 3, reason: 'error', errorBy: 6 } }, resolve))
    .toBe('Alice to 3rd on E6');
});
it('leaves other runner advances as they read today', () => {
  expect(formatEventDescription({ eventType: EventType.BASERUNNER_ADVANCE,
    payload: { runnerId: 'alice', fromBase: 2, toBase: 4, reason: 'wild_pitch' } }, resolve))
    .toBe('Alice scores');
});
```

The second format test pins today's text. Check `BASE_NAMES` and the current output before asserting, and keep it.

Also add to `packages/shared/src/utils/__tests__/game-state.test.ts` (or the file that tests `deriveGameState` runner moves): `should move a runner on an advance on the play with no linked play`. A runner on 1st followed by a `BASERUNNER_ADVANCE` `{ runnerId: 'r1', fromBase: 1, toBase: 3, reason: 'on_play' }` with no `relatedEventId` leaves first empty and `r1` on third. This is "On the throw" from the Advance sheet; it should pass already and pins it.

- [ ] **Step 2: Run to verify they fail**

Run: `pnpm --filter @baseball/shared test -- fielding-stats format-event`
Expected: the two error tests FAIL. The others pass.

- [ ] **Step 3: Implement**

- `fielding-stats`: for `BASERUNNER_ADVANCE` with `reason === 'error'` and a numeric `errorBy`, call `creditError(errorBy)`.
- `format-event`: when `reason === 'error'` and `errorBy` is set, append ` on E${errorBy}` to today's text.

- [ ] **Step 4: Run to verify they pass**

Run: `pnpm --filter @baseball/shared test -- fielding-stats format-event`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add packages/shared/src/utils
git commit -m "feat(shared): charge and show errors on runner advances"
```

---

### Task 3: PlayEntryPanel and PlaySequenceSheet

**Files:**
- Create: `apps/mobile/src/features/scoring/PlayEntryPanel.tsx`
- Create: `apps/mobile/src/features/scoring/PlaySequenceSheet.tsx`
- Test: `apps/mobile/src/features/scoring/__tests__/PlayEntryPanel.test.tsx`, `apps/mobile/src/features/scoring/__tests__/PlaySequenceSheet.test.tsx`

**Interfaces:**
- Consumes: `suggestFieldingSequences`, `fieldingSequenceLabel`, `OutKind`, `appendThrow`, `undoThrow`, `FIELDING_POSITION_NUMBERS` (shared).
- Produces:
  - `type PlayKind = OutKind | 'other'`
  - `PlayEntryPanel(props: { sequence: number[]; onSequenceChange: (next: number[]) => void; lockFirstFielder: boolean; outKind?: { selected: PlayKind | null; onSelect: (kind: PlayKind) => void } | null; suggestions: number[][]; labelKind?: OutKind | null; onRecord: (sequence: number[]) => void; recordDisabled?: boolean })`. This is a view with no state of its own. A suggestion tap calls `onRecord(suggestion)`, the Record button calls `onRecord(sequence)`, and grid taps go through `appendThrow`. Undo uses `undoThrow` when `lockFirstFielder` is set, and otherwise drops the last fielder. It shows the readout (testID `play-sequence-readout`), kind chips (testIDs `out-kind-groundout` … `out-kind-other`), the **SUGGESTED** row (testIDs `suggestion-6-3`, …; hidden when empty), the **OR TAP FIELDERS IN ORDER** grid (testIDs `fielder-1` … `fielder-9`) and Record (testID `play-record`).
  - `PlaySequenceSheet(props: { visible: boolean; title: string; subtitle?: string; initialSequence: number[]; seedIsGuess?: boolean; outKindRequired?: boolean; suggestionsFor: (firstFielder: number | null, kind: PlayKind | null) => number[][]; onRecord: (result: { sequence: number[]; outKind: PlayKind | null }) => void; onCancel: () => void })`. This is an `AppModal` sheet wrapping the panel, holding sequence and kind as state and resetting them on open. With `seedIsGuess`, the readout is gray, and Record without an edit returns `sequence: []`. Tapping a suggestion or a fielder, or pressing Undo, counts as an edit. With `outKindRequired`, Record is disabled until a kind is chosen, and suggestions appear only once both a kind and a first fielder exist. The layout follows today's Caught Stealing sheet in `score.tsx` (`CaughtStealingModal`), which Task 6 deletes.

- [ ] **Step 1: Write the failing tests**

Use the fake-timer `press` helper from `FieldLocationModal.test.tsx`.

- `PlayEntryPanel`:
  - `should record a suggestion in one tap`: press `suggestion-6-3` gives `onRecord([6, 3])`.
  - `should append fielders and record the built sequence`: from `[6]`, press `fielder-4` gives `onSequenceChange([6, 4])`. A rerender with `[6, 4, 3]` and a press of `play-record` gives `onRecord([6, 4, 3])`.
  - `should keep a locked first fielder on Undo`: from `[6]` with `lockFirstFielder`, Undo gives `onSequenceChange([6])`.
  - `should label single-fielder suggestions in scorebook notation`: `labelKind 'flyout'` with suggestion `[[8]]` shows text `F8`.
- `PlaySequenceSheet`:
  - `should record nothing for an untouched guess`: `initialSequence [7]`, `seedIsGuess`, press Record gives `onRecord({ sequence: [], outKind: null })`.
  - `should count a suggestion tap as confirming the guess`: a suggestions function returning `[[7, 2]]`, press `suggestion-7-2` gives `onRecord({ sequence: [7, 2], outKind: null })`.
  - `should require a kind when outKindRequired`: `play-record` is disabled. Press `out-kind-groundout`, then `fielder-6`, and `suggestion-6-3` appears; pressing it gives `onRecord({ sequence: [6, 3], outKind: 'groundout' })`.

- [ ] **Step 2: Run to verify they fail**

Run: `pnpm --filter mobile test -- PlayEntryPanel PlaySequenceSheet`
Expected: FAIL, the modules don't exist.

- [ ] **Step 3: Implement both components** to the Interfaces above. Use `indicatorStyle="black"` on the sheet's `ScrollView`.

- [ ] **Step 4: Run to verify they pass**

Run: `pnpm --filter mobile test -- PlayEntryPanel PlaySequenceSheet`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/mobile/src/features/scoring/PlayEntryPanel.tsx apps/mobile/src/features/scoring/PlaySequenceSheet.tsx apps/mobile/src/features/scoring/__tests__/PlayEntryPanel.test.tsx apps/mobile/src/features/scoring/__tests__/PlaySequenceSheet.test.tsx
git commit -m "feat(mobile): play entry panel and sheet with suggested sequences"
```

---

### Task 4: Batted-out entry in the field pop-up

**Files:**
- Modify: `apps/mobile/src/features/scoring/FieldLocationModal.tsx`
- Test: `apps/mobile/src/features/scoring/__tests__/FieldLocationModal.test.tsx`

**Interfaces:**
- Consumes: `PlayEntryPanel`, `PlayKind` (Task 3); `suggestFieldingSequences`, `likeliestOutKind` (Task 1).
- Produces: new optional props on `FieldLocationModal`:
  - `play?: 'out' | 'sac_fly' | 'sac_bunt' | 'double_play' | 'triple_play'`
  - `onRecordPlay?: (result: { battedBall: BattedBall; sequence: number[]; outKind: PlayKind | null }) => void`

  Without `play`, the pop-up behaves exactly as today (hits and errors).

  With `play`, once the ball is placed it shows `PlayEntryPanel` under the diagram instead of **Next**:
  - **Sequence** starts as `[fielder]` with `lockFirstFielder`. Choosing another fielder on the diagram restarts it at `[newFielder]`.
  - **Kind chips** appear only for `'out'`, pre-selected with `likeliestOutKind`.
  - **Suggestions** come from `suggestFieldingSequences`, using `outKind` for `'out'` and `firstFielder` from the selected fielder. `labelKind` is the chosen kind for `'out'`, `flyout` for `'sac_fly'`, and otherwise null.
  - **Recording** calls `onRecordPlay` with the ball, the sequence and the kind. `outKind` is null except for `'out'`.

  **Skip** still calls `onSkip`. Wrap the body in a `ScrollView` (`indicatorStyle="black"`) so it fits small phones.

- [ ] **Step 1: Write the failing tests**
  - `should pre-select the likeliest kind and suggest the play for an out`: with `play="out"`, `tapField` at the shortstop's spot (convert `FIELDER_SPRAY_POSITIONS[6]` with `fieldPointFromSpray`). `out-kind-groundout` is selected (`accessibilityState.selected`), and pressing `suggestion-6-3` gives `onRecordPlay({ battedBall: { sprayX, sprayY, firstFielder: 6 }, sequence: [6, 3], outKind: 'groundout' })`.
  - `should restart the sequence when another fielder is chosen`: after the tap above, press the fielder marker for 4. The readout shows `4` and `suggestion-4-3` exists.
  - `should change suggestions with the kind`: after a tap at fielder 8's spot, press `out-kind-lineout`. A suggestion labelled `L8` exists.
  - `should show no kind chips for a double play`: with `play="double_play"` and a tap at 6, `out-kind-groundout` is absent and `suggestion-6-4-3` exists.
  - `should keep today's Next for hits`: with no `play`, `Next` still calls `onNext`. Keep the existing tests passing unchanged.

- [ ] **Step 2: Run to verify they fail**

Run: `pnpm --filter mobile test -- FieldLocationModal`
Expected: the new tests FAIL.

- [ ] **Step 3: Implement** the props above in `FieldLocationModal.tsx`.

- [ ] **Step 4: Run to verify they pass**

Run: `pnpm --filter mobile test -- FieldLocationModal`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/mobile/src/features/scoring/FieldLocationModal.tsx apps/mobile/src/features/scoring/__tests__/FieldLocationModal.test.tsx
git commit -m "feat(mobile): enter batted outs in the field pop-up"
```

---

### Task 5: Rewire batted outs in PitchInput

**Files:**
- Modify: `apps/mobile/src/features/scoring/PitchInput.tsx`. This covers `chooseBattedBall`, `continueFromField`, `commitInPlay`, `handleOutPick` and the Out modal's step 1 (the Groundout…Other list, which is removed), DP and TP, the Sac Fly and Sac Bunt buttons, and the `<FieldLocationModal>` / `<ThrowSequenceModal>` render (around lines 1687–1735).
- Modify: `apps/mobile/src/features/scoring/batted-ball-fields.ts`
- Delete: `apps/mobile/src/features/scoring/ThrowSequenceModal.tsx`, `apps/mobile/src/features/scoring/__tests__/ThrowSequenceModal.test.tsx`
- Modify: `packages/shared/src/rules/batted-ball.ts` (delete `requiresThrowStep` and `THROW_STEP_EVENTS`; nothing else uses them) and its test
- Test: `apps/mobile/src/features/scoring/__tests__/batted-ball-fields.test.ts`, `pitch-input-hit-location.test.tsx`, `pitch-input-sacrifice.test.tsx`, plus any other `pitch-input-*` test that drives Out, DP or the throw step

**Interfaces:**
- Consumes: `FieldLocationModal` `play` / `onRecordPlay` (Task 4); `PlaySequenceSheet` (Task 3).
- Produces:
  - `battedBallPayloadFields(battedBall: BattedBall | null, throws?: readonly number[])`. With no ball and a non-empty `throws`, it now returns `{ fieldingSequence: [...throws] }`.
  - `commitInPlay(terminal: EventType, record: () => void, sequence?: number[])`. It always records at once with `battedBallPayloadFields(captured, sequence)`, and the throw step is gone.
  - The `PitchInput` props are unchanged.

The flow for Out, Sac Fly, Sac Bunt, Double Play and Triple Play:
- **With hit location on**, the field pop-up opens with the matching `play`. `onRecordPlay` stores the ball in `battedBallRef` and continues:
  - **Out:** map `outKind` to `BattedOutType` (`groundout`, `flyout`, `lineout`, `popout`, `other`). If `sacEligibilityForOutType` allows a sacrifice, open today's step 2 (the sacrifice question) with the sequence stashed. Otherwise commit `OUT`.
  - **Sac Fly / Sac Bunt / Triple Play:** commit.
  - **Double Play:** stash the sequence, run `handleDPTap`, and commit with the stash in `finishDoublePlay`.
- **When Skip is pressed in an Out pop-up, or hit location is off**, open `PlaySequenceSheet` with `outKindRequired` for Out, then continue the same way with no ball. Its title is "Out — who made the play?", or the play's name for the other outcomes.

- [ ] **Step 1: Write and update the failing tests**
  - `batted-ball-fields.test.ts`: `should keep the sequence when no location was recorded`. `battedBallPayloadFields(null, [6, 3])` equals `{ fieldingSequence: [6, 3] }`, and `battedBallPayloadFields(null)` stays `{}`.
  - `pitch-input-hit-location.test.tsx`: In play → Out → tap at fielder 6 → `suggestion-6-3` calls `onBattedBall` with `fieldingSequence: [6, 3]` and the spray keys, then `onRecordOut('groundout')`. The Groundout list and the throw step are never shown.
  - `pitch-input-hit-location.test.tsx`: `should open the sheet without a diagram after Skip`. Out → Skip → the sheet. Record is disabled until a kind is chosen. Choosing `out-kind-flyout`, then `fielder-8`, then Record calls `onBattedBall({ fieldingSequence: [8] })` with no spray keys, then `onRecordOut('flyout')`.
  - `pitch-input-sacrifice.test.tsx`: a flyout entered in the pop-up when a sac fly is eligible shows the sacrifice question. Choosing Sacrifice fly calls `onRecordSacFlyFromOut('flyout')` with the stashed sequence in `onBattedBall`. With 2 outs (no eligibility) it records `onRecordOut('flyout')` directly.
  - A double-play test (in the file that drives DP today): In play → Double Play → tap at 6 → `suggestion-6-4-3` → the DP runner picker → pick → `onRecordDoublePlay` with `fieldingSequence: [6, 4, 3]` in `onBattedBall`.
  - Rewrite every other existing test that taps the Groundout/Flyout list or the throw step's Done to use the new flow, keeping each test's original assertion about what is recorded.
  - `batted-ball.test.ts`: remove the `requiresThrowStep` tests.

- [ ] **Step 2: Run to verify they fail**

Run: `pnpm --filter mobile test -- pitch-input batted-ball-fields`
Expected: the new and updated tests FAIL.

- [ ] **Step 3: Implement** the flow above, and delete `ThrowSequenceModal` and `requiresThrowStep`.

- [ ] **Step 4: Run to verify they pass**

Run: `pnpm --filter mobile test -- pitch-input batted-ball-fields FieldLocationModal && pnpm --filter @baseball/shared test -- batted-ball && pnpm type-check`
Expected: PASS, with no type errors.

- [ ] **Step 5: Commit**

```bash
git add -A apps/mobile/src/features/scoring packages/shared/src/rules
git commit -m "feat(mobile): record batted outs from suggested plays"
```

---

### Task 6: Runner outs use the play sheet

**Files:**
- Modify: `apps/mobile/src/features/scoring/PitchInput.tsx` (`putoutStep` render, `askPutoutOrder`, `handleRunnerOutPick`)
- Modify: `apps/mobile/app/(tabs)/schedule/games/[gameId]/score.tsx` (delete `CaughtStealingModal`, `CS_PRESETS` and `STOLEN_BASE_LABEL` if unused; render `PlaySequenceSheet` for `caughtStealingFor`)
- Test: `apps/mobile/src/features/scoring/__tests__/pitch-input-runner-out-sequence.test.tsx`, `pitch-input-hold-runner.test.tsx`

**Interfaces:**
- Consumes: `PlaySequenceSheet` (Task 3); `suggestFieldingSequences` with `runner_thrown_out`, `runner_out` and `caught_stealing` (Task 1).
- Produces: no new exports. `onRecordRunnerOut` and `recordCaughtStealing` are called exactly as today.

The three sheets:

| Sheet | Title | Seed | Suggestions | Returns |
|---|---|---|---|---|
| Runner thrown out on a hit (`putoutStep` with a first fielder) | `Runner on {base} thrown out — who made the play?` | the batted ball's first fielder, as a guess | `runner_thrown_out` | the sheet's `sequence` |
| Runner Out | the same title | empty | `runner_out` | the sheet's `sequence` |
| Caught Stealing | `Caught stealing {2nd/3rd/home}` | empty | `caught_stealing` | the sheet's `sequence` |

Recording with an empty sequence stays allowed in all three.

- [ ] **Step 1: Write and update the failing tests**
  - `pitch-input-runner-out-sequence.test.tsx`: `should record a runner thrown out at home in one tap`. A single to LF (tap at 7) with the runner from 2nd set to thrown out → confirm → `suggestion-7-2` → `onRecordHitWithRunnerOutcomes` with that runner's `fieldingSequence: [7, 2]`.
  - `should record no sequence for an untouched guess`: the same play, Record without touching anything, and that runner has no `fieldingSequence`.
  - `should suggest the caught-stealing plays for Runner Out`: Runners → Runner Out → runner on 1st → `suggestion-2-6` → `onRecordRunnerOut('r1', 1, [2, 6])`.
  - Update the existing tests that used the old putout modal's Done to press `play-record`.

- [ ] **Step 2: Run to verify they fail**

Run: `pnpm --filter mobile test -- pitch-input-runner-out-sequence pitch-input-hold-runner`
Expected: the new tests FAIL.

- [ ] **Step 3: Implement** the table above in `PitchInput.tsx` and `score.tsx`.

- [ ] **Step 4: Run to verify they pass**

Run: `pnpm --filter mobile test -- pitch-input && pnpm type-check`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/mobile
git commit -m "feat(mobile): suggested plays for runners thrown out and caught stealing"
```

---

### Task 7: Advance button and sheet

**Files:**
- Create: `apps/mobile/src/features/scoring/advance-options.ts`
- Create: `apps/mobile/src/features/scoring/AdvanceSheet.tsx`
- Modify: `apps/mobile/src/features/scoring/BaserunnerDisplay.tsx`. Replace the props `onRecordStolenBase` and `onRecordAdvance` with `onOpenAdvance`, and its runner sheet shows one **Advance** button in place of Stolen Base and the two advance buttons.
- Modify: `apps/mobile/app/(tabs)/schedule/games/[gameId]/score.tsx`:
  - `RunnersPanel` row becomes Advance · Caught · Pickoff.
  - `handleRunnerAdvance` gains `toBase` and `errorBy`.
  - One `advanceFor` state renders `AdvanceSheet`.
- Test: `apps/mobile/src/features/scoring/__tests__/advance-options.test.ts`, `apps/mobile/src/features/scoring/__tests__/AdvanceSheet.test.tsx`

**Interfaces:**
- Consumes: `AdvanceReason` (shared), `FIELDING_POSITION_NUMBERS`.
- Produces:
  - `type AdvanceChoice = 'steal' | AdvanceReason.WILD_PITCH | AdvanceReason.PASSED_BALL | AdvanceReason.ON_PLAY | AdvanceReason.ERROR`
  - `fartherBases(currentBase: 2 | 3, occupied: ReadonlyArray<1 | 2 | 3>): Array<3 | 4>` (in `advance-options.ts`). It returns the bases above `currentBase` in order, stopping before the first occupied one. Home counts only when no base between is occupied.
  - `AdvanceSheet(props: { runner: { base: 1 | 2 | 3; runnerId: string; name: string } | null; occupiedBases: ReadonlyArray<1 | 2 | 3>; onRecord: (move: { runnerId: string; fromBase: 1 | 2 | 3; toBase: 2 | 3 | 4; choice: AdvanceChoice; errorBy?: number }) => Promise<void>; onClose: () => void })`. It moves through three steps:
    - **Reasons:** Stolen base, Wild pitch, Passed ball, On the throw, On an error. The last opens a fielder grid (testIDs `advance-error-fielder-1` … `-9`).
    - **Record:** the reason records a one-base move. After a steal, or after reaching Home, the sheet closes.
    - **Went farther?:** otherwise the sheet shows "Went farther?", with one button per base from `fartherBases(newBase, occupiedBases without the runner's old base)` (testIDs `advance-farther-3`, `advance-farther-4`) and Done. Each farther tap records one move from the runner's current base, with the same reason and `errorBy`, and the sheet stays open until Home or Done.
  - `score.tsx` `handleRunnerAdvance(fromBase, runnerId, reason, toBase = fromBase + 1, errorBy?)`. `onRecord` maps `steal` to the existing `handleStolenBase` and the rest to `handleRunnerAdvance`, which already writes `SCORE` at home.

- [ ] **Step 1: Write the failing tests**

```ts
// advance-options.test.ts
it('should offer every base ahead when the path is clear', () => {
  expect(fartherBases(2, [])).toEqual([3, 4]);
});
it('should stop before a base a runner holds', () => {
  expect(fartherBases(2, [3])).toEqual([]);
  expect(fartherBases(3, [])).toEqual([4]);
});
```

`AdvanceSheet.test.tsx`:
- `should record a wild pitch one base, then offer farther`: runner on 1st, empty bases. Pressing Wild pitch calls `onRecord({ runnerId: 'r1', fromBase: 1, toBase: 2, choice: 'wild_pitch' })`. Then `advance-farther-3` and `advance-farther-4` are shown, and pressing `advance-farther-3` calls `onRecord({ …, fromBase: 2, toBase: 3, choice: 'wild_pitch' })`.
- `should close after a steal without offering farther`: Stolen base gives `onRecord({ …, toBase: 2, choice: 'steal' })` and then `onClose`.
- `should ask the fielder for an error and carry it`: On an error → `advance-error-fielder-6` gives `onRecord({ …, choice: 'error', errorBy: 6 })`.
- `should not offer a base held by the runner ahead`: runner on 1st, with 3rd occupied. After Passed ball, no farther buttons are shown, only Done.

- [ ] **Step 2: Run to verify they fail**

Run: `pnpm --filter mobile test -- advance-options AdvanceSheet`
Expected: FAIL, the modules don't exist.

- [ ] **Step 3: Implement** `advance-options.ts`, `AdvanceSheet.tsx`, the `BaserunnerDisplay` prop change (themed classes only; it is scanned by `no-raw-colors`) and the `score.tsx` wiring.

- [ ] **Step 4: Run to verify they pass**

Run: `pnpm --filter mobile test -- advance-options AdvanceSheet no-raw-colors && pnpm type-check`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/mobile
git commit -m "feat(mobile): one Advance button per runner"
```

---

### Task 8: Docs, full verification, review

**Files:**
- Modify: `CLAUDE.md`. In the **HitLocation** entry, the field pop-up now holds the batted-out entry (kind pre-selected by `likeliestOutKind`, suggestions from `suggestFieldingSequences`, one tap records) and the throw step is gone. Add a **SuggestedPlay** glossary entry and an **AdvanceSheet (mobile)** entry covering the reasons, Went farther?, and `errorBy` on `BASERUNNER_ADVANCE` charged in fielding stats.

- [ ] **Step 1: Update `CLAUDE.md`** as above.
- [ ] **Step 2: Run the full checks**

Run: `pnpm test && pnpm type-check && pnpm lint`
Expected: all pass.

- [ ] **Step 3: Run CodeRabbit**

Run: `~/.local/bin/coderabbit review --agent --committed --base main -c CLAUDE.md`
Expected: findings triaged. Fix the real ones in their own commits.

- [ ] **Step 4: Check it in the app.** Use the iOS simulator (`run` skill, or the `mcp__Claude_Code_iOS_Simulator__control` attach → build → launch). Score these: a 6-3 groundout, an F8, a sac fly, a 6-4-3, a runner thrown out at home on a single, a caught stealing, and a wild pitch from 1st that goes to 3rd. Check the play feed and the On Base panel.
- [ ] **Step 5: Commit**

```bash
git add CLAUDE.md
git commit -m "docs: describe suggested plays and the Advance sheet"
```

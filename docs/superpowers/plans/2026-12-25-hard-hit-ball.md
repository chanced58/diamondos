# Hard Hit Ball Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let scorers answer "Hard hit ball?" Yes / No beside the ground ball / fly ball options, on web and phone, and have the answer decide the hard-hit stats.

**Architecture:** An optional `hardHit` boolean rides on the existing event payload. `@baseball/shared` owns the toggle, the payload field and the stats rule; each app has one small row component and passes the answer through the place it already builds batted-ball fields.

**Tech Stack:** TypeScript, React Native + NativeWind, Next.js, jest.

**Spec:** `docs/superpowers/specs/2026-12-25-hard-hit-ball-design.md`

## Global Constraints

- Label "Hard hit ball?", buttons "Yes" and "No". Optional: it never disables or delays recording.
- `hardHit` is written only when answered; blank means the key is absent.
- Not shown for a home run, sacrifice bunt, hit by pitch or catcher's interference.
- Unanswered plays give exactly today's stats. No migration; `game_events` stays append-only.
- Work only in `.claude/worktrees/hard-hit-ball`; another session uses the main checkout.
- Conventional Commits. No new native module.

## Review Focus

- Answer Yes, abandon the play, start another: the new play carries no answer (Task 3).
- Answer on an error, then Skip the field: the answer is still recorded (Task 3).
- Answer on a hit with runners on, then go through the runner prompt: still recorded (Task 3).
- Tap Yes twice: back to blank, and no key is written (Tasks 1, 3).
- Answer Yes on an Out, then call it a sac bunt: a bunt never counts as hard hit (Task 1).

---

### Task 1: Shared field, helpers and stats

**Files:**
- Modify: `packages/shared/src/types/game-event.ts` (`HitPayload`, `OutPayload`, `SacrificePayload`)
- Modify: `packages/shared/src/rules/batted-ball.ts`
- Modify: `packages/shared/src/utils/batting-stats.ts`
- Test: `packages/shared/src/rules/__tests__/batted-ball.test.ts`, `packages/shared/src/utils/__tests__/batting-stats.test.ts`

**Interfaces — Produces** (exported from `@baseball/shared`):
- `type HardHitAnswer = boolean | null`
- `toggleHardHit(current: HardHitAnswer, tapped: boolean): HardHitAnswer`
- `hardHitField(answer: HardHitAnswer | undefined): { hardHit?: boolean }`
- `hardHitAnswerFrom(payload: unknown): HardHitAnswer` (null unless `payload.hardHit` is a boolean)

- [ ] **Step 1: Write the failing tests**

```ts
// batted-ball.test.ts
expect(toggleHardHit(null, true)).toBe(true);
expect(toggleHardHit(true, true)).toBeNull();
expect(toggleHardHit(true, false)).toBe(false);
expect(hardHitField(null)).toEqual({});
expect(hardHitField(undefined)).toEqual({});
expect(hardHitField(false)).toEqual({ hardHit: false });
expect(hardHitAnswerFrom({ hardHit: false })).toBe(false);
expect(hardHitAnswerFrom({ hardHit: 'yes' })).toBeNull();
expect(hardHitAnswerFrom(undefined)).toBeNull();
```

In `batting-stats.test.ts`, `describe('deriveBattingStats — the scorer says hard hit')`, one event each for `p1`; expected `[hardHitBalls, battedBalls, qab]`:

| Event and payload | Expected |
|---|---|
| HIT single, `hardHit: true` | 1, 1, 1 |
| HIT single, line drive, `hardHit: false` | 0, 1, 1 |
| HIT home run, `hardHit: false` | 1, 1, 1 |
| HIT single, `fieldersChoice`, `hardHit: true` | 1, 1, 1 |
| OUT groundout, `hardHit: true` | 1, 1, 1 |
| OUT lineout, line drive, `hardHit: false` | 0, 1, 0 |
| FIELD_ERROR, `hardHit: true` | 1, 1, 1 |
| SACRIFICE_FLY, `hardHit: true` | 1, 1, 1 |
| SACRIFICE_FLY, no answer | 0, 1, 1 |
| SACRIFICE_BUNT, `hardHit: true` | 0, 1, 1 |
| DOUBLE_PLAY / TRIPLE_PLAY, `hardHit: true` | 1, 1, 1 |
| DOUBLE_PLAY / TRIPLE_PLAY, `hardHit: false` | 0, 1, 0 |
| DOUBLE_PLAY / TRIPLE_PLAY, no answer | 0, 0, 0 |

- [ ] **Step 2: Run and see them fail**

Run: `pnpm --filter @baseball/shared test -- batted-ball batting-stats`
Expected: FAIL (helpers not exported; wrong counts)

- [ ] **Step 3: Implement**

Add `hardHit?: boolean` to the three payload types and the helpers to `batted-ball.ts`. `isHardHit` takes a fourth argument, the payload's answer: home run first (always true), then a boolean answer, then today's rule. Pass it at the HIT, OUT and FIELD_ERROR calls. SACRIFICE_FLY counts a hard-hit ball only on `true`. DOUBLE_PLAY and TRIPLE_PLAY share one helper: any answer adds a batted ball, `true` also adds a hard-hit ball and the QAB. SACRIFICE_BUNT is unchanged.

- [ ] **Step 4: Run the whole package**

Run: `pnpm --filter @baseball/shared test && pnpm --filter @baseball/shared type-check`
Expected: PASS, no existing test edited

- [ ] **Step 5: Commit** — `feat(shared): let the scorer say a ball was hard hit`

### Task 2: Phone row and the screens that show it

**Files:**
- Create: `apps/mobile/src/features/scoring/HardHitRow.tsx`
- Modify: `PlayEntryPanel.tsx`, `FieldLocationModal.tsx`, `PlaySequenceSheet.tsx` (same folder)
- Test: their existing files in `__tests__/`

**Interfaces:**
- Consumes: `HardHitAnswer`, `toggleHardHit`
- Produces: `interface HardHitControl { value: HardHitAnswer; onChange: (next: HardHitAnswer) => void }`; `HardHitRow(props: HardHitControl)`; an optional prop `hardHit?: HardHitControl | null` on all three components (absent or null hides the row)

- [ ] **Step 1: Write the failing tests** (testIDs `hard-hit-yes`, `hard-hit-no`)
  - Panel: "should show the hard hit row after the kinds of out"; pressing Yes with `value: null` calls `onChange(true)`, with `value: true` calls `onChange(null)`; the selected button has `accessibilityState.selected` true; no row without the prop; Record stays enabled with `value: null`.
  - Field pop-up: with the prop, row present when no `play` is given (errors, fielder's choice) before and after the ball is placed; exactly one row for `play="out"` before and after placing; none when `fielderApplies={false}` or `play="sac_bunt"`, even with the prop.
  - Sheet: row shown when `hardHit` is passed, absent otherwise (runner putouts).

- [ ] **Step 2: Run and see them fail**

Run: `pnpm --filter mobile test -- PlayEntryPanel FieldLocationModal PlaySequenceSheet`

- [ ] **Step 3: Implement**

`HardHitRow` is stateless and copies the out-kind chip styling. The panel renders it directly below the chips. The pop-up passes the control to the panel once a batted out is being entered, and otherwise renders the row under the diagram. No component holds the answer itself.

- [ ] **Step 4: Run the same command.** Expected: PASS
- [ ] **Step 5: Commit** — `feat(mobile): hard hit ball row for the play-entry screens`

### Task 3: Phone recording

**Files:**
- Modify: `apps/mobile/src/features/scoring/batted-ball-fields.ts`, `PitchInput.tsx`
- Check: every in-play handler in `apps/mobile/app/(tabs)/schedule/games/[gameId]/score.tsx` spreads `battedBallSlot.take()` into the batter's event (for a fielder's choice, the HIT)
- Test: `__tests__/batted-ball-fields.test.ts`, `__tests__/pitch-input-hit-location.test.tsx`

**Interfaces:**
- Consumes: Task 2's `hardHit` props, `hardHitField`
- Produces: `battedBallPayloadFields(battedBall, throws?, hardHit?: HardHitAnswer)`; `BattedBallPayloadFields.hardHit?: boolean`

- [ ] **Step 1: Write the failing tests**

```ts
expect(battedBallPayloadFields(null, undefined, true)).toEqual({ hardHit: true });
expect(battedBallPayloadFields(null, undefined, null)).toEqual({});
```

  In `pitch-input-hit-location.test.tsx`, asserting on `onBattedBall`:
  - 1B: no row on the field pop-up; Skip; the row shows on "How was it hit?"; Yes, Ground ball: `{ hardHit: true }`
  - 1B, Skip, Yes, Yes, Ground ball: `{}`
  - 1B, place, Next, No, Line drive: `objectContaining({ hardHit: false })`
  - HR: no row on the field pop-up or on "How was it hit?"
  - 1B with a runner on, Skip, Yes, Ground ball, confirm the runner prompt: `objectContaining({ hardHit: true })`
  - 1B with a runner on, Skip, Yes, Ground ball, cancel the runner prompt, then In play, 1B, Skip, Ground ball, confirm: last call has no `hardHit`
  - 1B, Skip, Yes, Cancel on "How was it hit?", then In play, Error, Skip, pick a fielder: no `hardHit`
  - Error, Yes, Skip, pick a fielder: `{ hardHit: true }`
  - Out, No, place, suggestion 6-3: `objectContaining({ hardHit: false, fieldingSequence: [6, 3] })`
  - Out, Yes, Skip, then Ground and Record in the sheet: `objectContaining({ hardHit: true })`
  - Sac Fly with a runner on and runner outcomes supported, Yes, Skip, Record, Confirm Sac Fly: `objectContaining({ hardHit: true })`
  - Sac Bunt: no row on the pop-up or the sheet
  - Two plays in a row, Yes only on the first: the second has no `hardHit`
  - Hit location off: Out shows the row in the sheet; 1B shows it on "How was it hit?"

- [ ] **Step 2: Run and see them fail**

Run: `pnpm --filter mobile test -- batted-ball-fields pitch-input-hit-location`

- [ ] **Step 3: Implement**

Hold the answer in `PitchInput` as state (for display) **and** a ref, set together by one function. `commitInPlay` must read the ref: the `proceed` / `finish` callbacks are created before the scorer answers, so state read there is stale. Clear both in `openInPlay`, `commitInPlay` and `discardBattedBall`. Render `HardHitRow` in the "How was it hit?" modal above its three buttons, unless the hit is a home run. Pass the control to `FieldLocationModal` for every play except a hit (the field request must say so), and to the batted-out `PlaySequenceSheet` except for `sac_bunt`; never to the putout sheet.

- [ ] **Step 4: Run** `pnpm --filter mobile test && pnpm --filter mobile type-check`. Expected: PASS
- [ ] **Step 5: Commit** — `feat(mobile): record whether a ball was hard hit`

### Task 4: Web scorer and corrections

**Files:**
- Create: `apps/web/src/components/game/HardHitRow.tsx`
- Modify: `apps/web/src/app/(app)/games/[gameId]/score/ScoringBoard.tsx`, `apps/web/src/components/game/GameHistoryTree.tsx`
- Test: `apps/web/src/components/game/__tests__/HardHitRow.test.tsx` (web jest runs in node: use `renderToStaticMarkup`)

**Interfaces:**
- Consumes: `HardHitAnswer`, `toggleHardHit`, `hardHitField`, `hardHitAnswerFrom`
- Produces: `HardHitRow({ value, onChange }: { value: HardHitAnswer; onChange: (next: HardHitAnswer) => void })`

- [ ] **Step 1: Write the failing test** — markup contains "Hard hit ball?", "Yes", "No"; `aria-pressed="true"` appears zero times for `null` and once for `true` and for `false`.
- [ ] **Step 2: Run and see it fail** — `pnpm --filter web test -- HardHitRow`
- [ ] **Step 3: Implement the row** with `type="button"` and themed classes only (no raw hex, no `dark:`).
- [ ] **Step 4: Scorer.** Add `hardHit` state, cleared in `resetAnnotations`. Replace the four copies of `sprayExtra` with one function, `battedBallExtra()`, returning the spray keys plus `hardHitField(hardHit)`, called before `resetAnnotations`; the runner-outcome prompt already carries that object. Show the row above the three trajectory buttons unless `pendingResult === 'home_run'`.
- [ ] **Step 5: Corrections.** In all four "How was it hit?" steps (`ReplaceEventPanel`, `AddEventPanel`, `AddPitchButton`, `ReplayAtBatPanel`), show the row on the same rule and spread `hardHitField(hardHit)` in the hit, out and error handlers. Replace and Replay start from the original play's answer (`hardHitAnswerFrom`), so correcting something else keeps it. `AddPitchButton` stays mounted: clear the answer when it closes.
- [ ] **Step 6: Run** `pnpm --filter web test && pnpm --filter web type-check && pnpm --filter web lint`. Expected: PASS, `no-raw-colors` included
- [ ] **Step 7: Check in the browser** on the home page scoring demo (it renders `ScoringBoard`, no sign-in): the row shows for Single and Out, not HR; Back keeps the answer; Cancel and the next play clear it.
- [ ] **Step 8: Commit** — `feat(web): hard hit ball row in the scorer and play corrections`

### Task 5: Docs and full check

**Files:** Modify `CLAUDE.md` (add a **HardHitBall** glossary row after **SuggestedPlay**)

- [ ] **Step 1:** The row covers: where it shows and doesn't, `hardHit` absent when blank, the answer beating the guess, the double/triple play rule, and deploying the web no later than the mobile build.
- [ ] **Step 2:** Run `pnpm test && pnpm type-check && pnpm lint`. Expected: PASS
- [ ] **Step 3:** Check the row on the iOS simulator if the scorer can be reached; otherwise report it as not checked.
- [ ] **Step 4:** Commit `docs: describe the Hard Hit Ball answer`, then run CodeRabbit on the branch against `feature/suggested-plays` and fix real findings.

# Draggable Fielders Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Record a ball in play by dragging a lettered fielder to it, and build the throws by tapping fielders on the same field, on phone and web.

**Architecture:** `@baseball/shared` owns the rules: where circles stand, which move aside, and what a drag, tap or placed ball does to the play (a pure state object). Each app has one field component that turns touches into those calls. Events and payload keys stay as they are.

**Tech Stack:** TypeScript, React Native 0.86 (built-in responder events, `react-native-svg`), Next.js 14 (pointer events, SVG), jest.

**Spec:** `docs/superpowers/specs/2026-12-25-draggable-fielders-design.md`

## Global Constraints

- Circle labels come from `FIELDING_POSITION_NUMBERS[].abbr`: P, C, 1B, 2B, 3B, SS, LF, CF, RF. The sequence line stays in numbers (6-4-3).
- Phone circles are 40pt, with at least 8pt between them on a 311pt-wide field.
- Movement under 8 screen px/pt is a tap. A drop outside the 240×200 drawing changes nothing.
- Before a ball is placed, tapping a circle does nothing. Home run: no circles, no fielder saved.
- Screens with no field keep their numbered grid.
- No migration, no new native module, no change to games already scored. The only payload addition: web singles, doubles and triples save `fieldingSequence: [firstFielder]`.
- Every phone modal goes through `AppModal`; scorer scrollables set `indicatorStyle="black"`.
- Work in `.claude/worktrees/draggable-fielders` on `feature/draggable-fielders`. Conventional Commits.
- Order: Task 1, then Hard Hit Ball (its own plan, `feature/hard-hit-ball-buttons`), then Tasks 2–6 on top of it. Find code by name: line numbers move with each merge.

## Review Focus

- The phone sheet scrolls while a circle is held, so the drag is lost (Task 4).
- The system takes the touch mid-drag (a call, a notification swipe): the circle goes back and nothing changes (Tasks 4, 5).
- A ball dropped on another fielder hides him, so he can't take the throw (Task 2).
- The field is dragged after the throws are stashed (web sacrifice or fielder's-choice question): the location and sequence would disagree, so the field is locked there (Task 5).
- One play is cancelled and another started: no fielder or throw carries over (Tasks 4, 5).

---

### Task 1: Merge `main` into suggested plays

**Files:** conflicts expected in `CLAUDE.md`, `apps/mobile/app/(tabs)/schedule/games/[gameId]/score.tsx`, `apps/mobile/src/features/scoring/PitchInput.tsx`, `apps/web/src/lib/game-stats/derive.ts`, `packages/shared/src/utils/{fielding-stats,format-event,line-score}.ts`

- [ ] **Step 1:** Confirm with the Hard Hit Ball session that it has not merged `main` already. If it has, merge its branch here and go to Step 4.
- [ ] **Step 2:** `git fetch origin && git merge origin/main`, on `feature/draggable-fielders`.
- [ ] **Step 3:** Resolve, keeping both sides' behavior:
  - `main`'s runner outcomes on sacrifices, sub pickers and opponent-pitcher changes all stay.
  - Batted outs are entered through `FieldLocationModal` / `PlaySequenceSheet`, not `ThrowSequenceModal`. Where `main` runs a step after its throw step, run it after the play is recorded in the sheet.
  - Errors on runner advances are charged once, through `advanceErrorBy`.
  - Delete `ThrowSequenceModal` and `requiresThrowStep` only if nothing uses them afterwards.
- [ ] **Step 4:** `pnpm install && pnpm test && pnpm type-check && pnpm lint`. Expected: PASS, with no test from either side deleted. A test may be edited only where it drove the old throw step; list each in the commit body.
- [ ] **Step 5:** Commit the merge. Fast-forward `feature/suggested-plays` to it, then tell the Hard Hit Ball session it is ready.
- [ ] **Step 6:** When Hard Hit Ball is finished, merge `feature/hard-hit-ball-buttons` here and run Step 4 again.

### Task 2: Shared circle positions

**Files:**
- Modify: `packages/shared/src/rules/batted-ball.ts`
- Test: `packages/shared/src/rules/__tests__/batted-ball.test.ts`

**Interfaces — Produces:**
- `fielderMarkerPoints(ball: FieldPoint | null, firstFielder: number | null, markerSize: number): Record<number, FieldPoint>`, in drawing units, with `interface FieldPoint { x: number; y: number }`
- `sprayFromDrop(x: number, y: number): { sprayX: number; sprayY: number } | null` (null outside the drawing)

- [ ] **Step 1: Write the failing tests**
  - `should leave 8pt between 40pt circles on a 311pt field`: every pair of `FIELDER_SPRAY_POSITIONS`, through `fieldPointFromSpray` and scaled by 311/240, is at least 48 apart.
  - `should make each spot its own nearest fielder`: for 1–9, `nearestFielder(spot.sprayX, spot.sprayY)` is that position.
  - `should stand the first fielder at the ball`: `fielderMarkerPoints({x: 60, y: 60}, 6, 28)[6]` equals `{x: 60, y: 60}`; position 4 is at its own spot.
  - `should keep every circle reachable wherever the ball lands`: for balls every 3 units over x 45–195, y 35–185, each first fielder, and sizes 28 and 30.9, every pair of centres is at least `0.6 * size` apart and inside 0–240 × 0–200.
  - `should move nobody aside when there is no first fielder`.
  - `sprayFromDrop(-1, 50)` and `sprayFromDrop(50, 201)` are null; `sprayFromDrop(120, 35)` is `{ sprayX: 0.5, sprayY: 1 }`.
- [ ] **Step 2:** `pnpm --filter @baseball/shared test -- batted-ball`. Expected: FAIL.
- [ ] **Step 3: Implement.** New infield spots; the others are unchanged:

```ts
3: { sprayX: 0.82, sprayY: 0.42 },
4: { sprayX: 0.66, sprayY: 0.62 },
5: { sprayX: 0.18, sprayY: 0.42 },
6: { sprayX: 0.34, sprayY: 0.62 },
```

  A circle whose centre is within `0.75 * markerSize` of the ball moves straight away from it to exactly that distance, then is clamped to the drawing. If it is less than 1 unit from the ball, it moves toward (120, 120) instead.
- [ ] **Step 4:** Run `pnpm --filter @baseball/shared test`. Expected: PASS, existing `nearestFielder` and `likeliestOutKind` tests unedited.
- [ ] **Step 5:** Commit `feat(shared): space the fielders and keep them clear of the ball`.

### Task 3: Shared field-play rules

**Files:**
- Create: `packages/shared/src/rules/field-play.ts`; export it from `rules/index.ts`
- Modify: `appendThrow` in `batted-ball.ts`, gaining a third argument `max = MAX_FIELDING_SEQUENCE`
- Test: `packages/shared/src/rules/__tests__/field-play.test.ts`

**Interfaces — Produces:**

```ts
interface FieldPlay {
  location: { sprayX: number; sprayY: number } | null;
  firstFielder: number | null;
  sequence: number[];
}
const EMPTY_FIELD_PLAY: FieldPlay;
placeBall(point, fielderApplies: boolean): FieldPlay;
dropFielder(position: number, point): FieldPlay;
pressFielder(play: FieldPlay, position: number, taps: 'first_fielder' | 'throws', max?: number): FieldPlay;
```

- [ ] **Step 1: Write the failing tests** (`p` = `{ sprayX: 0.34, sprayY: 0.62 }`)

| Call | Expected `firstFielder`, `sequence` |
|---|---|
| `placeBall(p, true)` | 6, [6] |
| `placeBall(p, false)` | null, [] |
| `dropFielder(5, p)` | 5, [5] |
| `pressFielder(EMPTY_FIELD_PLAY, 6, either)` | null, [] (same object) |
| drop 6, press 4 as `first_fielder` | 4, [4], location unchanged |
| drop 6, press 6 as `first_fielder` | null, [], location unchanged |
| drop 6, press 4 then 3 as `throws` | 6, [6, 4, 3] |
| drop 3, press 3 as `throws` | 3, [3] |
| drop 3, press 6 then 3 as `throws` | 3, [3, 6, 3] |
| sequence of five, press another as `throws` | unchanged; with `max` 8 it is added |

- [ ] **Step 2:** `pnpm --filter @baseball/shared test -- field-play`. Expected: FAIL.
- [ ] **Step 3:** Implement on `nearestFielder` and `appendThrow`.
- [ ] **Step 4:** `pnpm --filter @baseball/shared test && pnpm --filter @baseball/shared type-check`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(shared): rules for placing, dragging and tapping fielders`.

### Task 4: Phone

**Files:** in `apps/mobile/src/features/scoring/`
- Modify: `FieldDiagram.tsx`, `FieldLocationModal.tsx`, `PlayEntryPanel.tsx`
- Create: `FielderMarker.tsx` (one circle and its touch handling)
- Test: `__tests__/FieldLocationModal.test.tsx`, `PlayEntryPanel.test.tsx`, `pitch-input-hit-location.test.tsx`

**Interfaces:**
- Consumes: Tasks 2 and 3
- Produces: `FieldDiagram({ location, firstFielder, playFielders: number[], showFielders?, onPlaceBall, onDropFielder(position, point), onPressFielder(position), onDragActiveChange(active: boolean) })`; `PlayEntryPanel` prop `showFielderGrid?: boolean` (default true)

- [ ] **Step 1: Write the failing tests.** Add helpers that fire `responderGrant`, `responderMove`, `responderRelease` and `responderTerminate` with `nativeEvent: { pageX, pageY }` on `fielder-marker-N`; replace `press` on markers with a no-movement grant and release.
  - Dragging 6 by (-20, +10) on a 240×200 layout calls `onDropFielder(6, …)` with the spray of its spot moved by (-20, +10); on a 480×400 layout the same finger movement counts half.
  - A 5pt movement calls `onPressFielder(6)` only. Moving 40pt out and back is a drop, not a tap.
  - A drop outside, and `responderTerminate`, call neither, and the circle is back at its spot.
  - `responderTerminationRequest` answers false. The sheet's ScrollView has `scrollEnabled` false between grant and release or terminate, true otherwise.
  - Hit: drag 6, press 4, Next gives `firstFielder: 4`. Drag 6, tap 6, Next gives `firstFielder: null`.
  - Out: drag 6, tap 4, tap 3, Record gives `sequence: [6, 4, 3]`, `firstFielder: 6`. Undo then shows `6-4`. Dragging 5 afterwards shows `5`.
  - Tapping a circle before the ball is placed changes nothing.
  - Out pop-up has no `fielder-3` grid button; `PlaySequenceSheet` still does.
  - Reopening the pop-up starts empty. Home run shows no circles.
  - An `activate` accessibility action on a circle calls `onPressFielder`.
- [ ] **Step 2:** `pnpm --filter mobile test -- FieldLocationModal PlayEntryPanel pitch-input-hit-location`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - `FielderMarker` uses React Native's responder props directly (the system under `PanResponder`, and testable without its touch history). The new centre is the circle's drawn centre plus the finger's movement. Track the greatest distance moved, for the 8pt rule.
  - While held: scale 1.25 and drawn above the others. In the play: `#1d4ed8` fill, white text. First fielder: 3pt `#ef4444` ring.
  - `FieldLocationModal` replaces `location`, `fielder` and `sequence` with one `FieldPlay`; `taps` is `'throws'` when `play` is set, else `'first_fielder'`. The kind of out is re-guessed on every placed ball, dragged or tapped. Ignore everything once `recorded`.
  - Hints: before placing, "Drag a fielder to the ball, or tap where it went."; hit or error, "Tap a fielder to change who touched it first."; out, "Tap a common play, or the fielders in throwing order." The home run hint is unchanged.
- [ ] **Step 4:** `pnpm --filter mobile test && pnpm --filter mobile type-check && pnpm --filter mobile lint`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(mobile): drag a fielder to the ball and tap the throws on the field`.

### Task 5: Web

**Files:** in `apps/web/src/app/(app)/games/[gameId]/score/`
- Create: `HitLocationPicker.tsx` (moves `SprayChartPicker` out of `ScoringBoard.tsx`)
- Modify: `ScoringBoard.tsx`
- Test: `__tests__/HitLocationPicker.test.tsx` (`@jest-environment jsdom`, Testing Library)

**Interfaces:**
- Consumes: Tasks 2 and 3
- Produces: `HitLocationPicker({ play: FieldPlay, showFielders, locked, onPlaceBall, onDropFielder, onPressFielder, onClear: (() => void) | null })`

- [ ] **Step 1: Write the failing tests.** Stub the SVG's `getBoundingClientRect` to 480×400. jsdom has no `PointerEvent`: define one extending `MouseEvent`, and stub `setPointerCapture`.
  - Nine buttons named by position, none with a digit except 1B, 2B, 3B.
  - Drag, tap, drop outside and `pointercancel` behave as in Task 4. A drag does not also fire `onPlaceBall`.
  - Clicking empty field calls `onPlaceBall`. Enter and Space on a circle call `onPressFielder`.
  - `locked`: nothing is called. `showFielders={false}`: no buttons.
- [ ] **Step 2:** `pnpm --filter web test -- HitLocationPicker`. Expected: FAIL.
- [ ] **Step 3: Implement the picker.** Circles are 28 drawing units wide, SVG `<g role="button" tabIndex={0}>`, with `touch-action: none` on circles only so the page still scrolls elsewhere. Same colors as the phone. Remove the CF / LF / RF, Infield and Short OF text.
- [ ] **Step 4: Wire `ScoringBoard`.** Replace `sprayPoint` and `fieldingSequence` with one `FieldPlay` state, reset in `resetAnnotations`.
  - Result, trajectory and error steps: taps are `'first_fielder'`. Fielding play order: `'throws'`, `max` 8.
  - Entering fielding play order, and going back from it, sets the sequence to `[firstFielder]`, or `[]` without one. With the spray chart off, the grid stays and appends with `appendThrow(…, 8)`.
  - `locked` during the sacrifice and fielder's-choice runner questions. `showFielders` is false when `pendingResult` is `home_run`. `onClear` is given only on the result step.
  - Error step with the field showing: a button "Error — SS" (the first fielder's letters) calls `handleError`, disabled with none; the grid shows only when the spray chart is off.
  - `handleInPlay` adds `fieldingSequence: [firstFielder]` to singles, doubles and triples, including those that go through the runner-outcome prompt, and only when a location is recorded. Never to a home run.
  - Prompt under the result buttons: "Drag a fielder to the ball, or tap the field, to mark where it was hit".
- [ ] **Step 5:** `pnpm --filter web test && pnpm --filter web type-check && pnpm --filter web lint`. Expected: PASS.
- [ ] **Step 6: Check in the browser** at `/demo/scorekeeper` (no sign-in), with mouse and at phone width: drag SS, Out, Ground Ball, tap 2B and 1B, Record shows 6-4-3; an error; a home run; Cancel then a new play starts empty; spray chart off shows the grids; sacrifice question locks the field.
- [ ] **Step 7:** Commit `feat(web): drag a fielder to the ball in the web scorer`.

### Task 6: Docs, devices, review

- [ ] **Step 1:** Update **HitLocation** and **SuggestedPlay** in `CLAUDE.md`: drag and tap rules, the shared `field-play` module, where the grid remains, and web hits saving the first fielder.
- [ ] **Step 2:** `pnpm test && pnpm type-check && pnpm lint`. Expected: PASS.
- [ ] **Step 3:** On the smallest available iPhone simulator and an Android emulator: drag near the sheet's edges, drag with the sheet scrolled, drop SS on 3B then tap 3B. If the scorer can't be reached without signing in, report which checks were not done.
- [ ] **Step 4:** Commit `docs: describe draggable fielders`, run CodeRabbit against `main`, and fix real findings.
- [ ] **Step 5:** Open the PR covering suggested plays, Hard Hit Ball and draggable fielders. Deploy the web before the phone build. Do not merge: merging to `main` deploys.

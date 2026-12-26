# Draggable position circles on the hit-location field — design

Date: 2026-12-25. Status: awaiting approval.
Scope: mobile scorer (`apps/mobile`), web scorer (`apps/web`), field geometry
(`@baseball/shared`).

## Why

The scorer should see one field with every fielder where he plays, and record a
ball in play by moving the fielder to it. Today the phone's field has lettered
circles that can't be dragged, throws are picked from a numbered grid below it,
and the web's field has no fielders at all.

## Goals

- Circles labelled P, C, 1B, 2B, 3B, SS, LF, CF, RF, standing where they play.
- Drag a circle to the hit: one move records the location and the first fielder.
- Build the throws by tapping circles on the same field. No numbered grid beside it.

Non-goals: screens with no field keep their grid (hit location off, Skip, caught
stealing, pickoff, runner out, the Advance sheet's error picker, web play
corrections); the home page demo; the read-only spray charts.

Anti-goals: slower routine outs; any change to games already scored.

## Approaches

1. **On top of the suggested-plays work.** One-screen entry already exists there.
   Costs a merge of `main` with seven conflicting files. Picked by Chance.
2. **From `main`.** Ships sooner, but rebuilds one-screen entry and forces rework
   of suggested plays.

Ruled out: dragging with a separate throw step. Chance wants throws on the field.

## Design

**The rule:** the first fielder stands at the ball. Everyone else stands at his spot.

| Action | Hit or error | Out |
|---|---|---|
| Drag a circle | Sets location and first fielder | Same, and restarts the throws |
| Tap empty field | Places the ball; nearest fielder goes to it | Same, and restarts the throws |
| Tap another circle | He becomes the first fielder | Adds a throw to him |
| Tap the first fielder | Clears him (ball over the wall) | Adds a throw back to him (3-6-3); ignored twice in a row |
| Undo | Not shown | Removes the last throw, never the first fielder |

- Before the ball is placed, tapping a circle does nothing; the hint says to drag a
  fielder or tap the field.
- A short movement counts as a tap, not a drag. Dropping outside the drawing puts
  the circle back and changes nothing.
- The held circle grows and sits on top. Its centre is the location.
- Fielders in the play are filled blue; the first also has a red ring for the ball.
  The order is read from the sequence line, which stays in scorebook numbers (6-4-3).
- If the ball lands on another fielder's circle, that circle shifts just enough to
  stay tappable.
- Home run: no circles, tap only, as today.

**Spacing.** First and third base move toward their bags and second and short move
apart, leaving at least 8pt between 40pt circles on a 311pt-wide field (the smallest
phone). The nearest-fielder guess uses the same spots, so it shifts slightly too.

**Phone.** The field pop-up keeps the kind-of-out chips, suggested plays and Record.
"Or tap fielders in order" and its grid go away there only. The sheet scrolls, so
scrolling is locked while a circle is held. Dragging uses React Native's built-in
`PanResponder`: no new native module.

**Web.** `SprayChartPicker` moves out of `ScoringBoard.tsx` into its own component
with the nine circles, using pointer events so mouse and touch both work. Its CF /
LF / RF text goes away.
- Before and during result and trajectory, taps follow the "hit or error" column.
- At "Fielding play order" the sequence starts from the first fielder and taps add
  throws. The grid shows only when the spray chart is off.
- "Who made the error?" starts from the first fielder; a tap changes him and one
  button records it.

**Data.** Same events and payload keys. One addition: a web hit now also saves its
first fielder in `fieldingSequence`, as the phone already does. No migration.

## Builder's calls (not discussed)

The "first fielder stands at the ball" rule, no tapping before the ball is placed,
the shift for covered circles, the web error button, and saving the first fielder
on web hits. Check that every fielding reader ignores `fieldingSequence` on a hit.

## Tests

- Shared: circle spots keep the minimum gap; each spot's nearest fielder is himself.
- Phone and web: drag sets location and fielder; a short drag is a tap; a drop
  outside changes nothing; throws build and undo; a new drag restarts them; home run
  shows no circles; the recorded payload matches today's shape.
- By hand: drag on the iOS simulator, an Android emulator and a touch browser,
  including on the smallest phone.

## Release

Merge `main` into the suggested-plays work first and get its tests passing, then
build this on top. Needs a new mobile build. Update the HitLocation and SuggestedPlay
entries in `CLAUDE.md`. Hard Hit Ball adds a row to the same pop-up and is built
separately.

# Suggested plays in the mobile scorer — design

Date: 2026-12-16. Status: approved. Scope: mobile scorer (`apps/mobile`), with the
suggestion rules in `@baseball/shared` so the web scorer can adopt them later.

## Why

Scoring speed during live games. A routine 6-3 groundout takes 7 taps today
(In play → Out → field tap → Next → Groundout → 3 → Done); most of those taps
confirm what the field tap already implies. Runner plays are spread over five
buttons per runner.

## Goals

- Record a routine out in 4 taps: In play → Out → field tap → suggested play.
- Suggest the common fielding sequence for every out that takes one.
- One **Advance** button per runner instead of Steal / Wild pitch / Passed ball,
  adding "on the throw" and "on an error".

Non-goals: the web scorer (later, reusing the shared rules); earned-run changes;
suggesting hit types or runner outcomes on hits.

Anti-goals: a suggestion that records something the scorer did not tap; a flow
slower than today for an unusual play.

## Design

### 1. Batted outs: the play is entered in the field pop-up

After **Out**, **Sac Fly**, **Sac Bunt**, **Double Play** or **Triple Play**, the
field pop-up (`FieldLocationModal`) shows, once the ball is placed, below the
diagram:

- **Kind of out** — Ground · Fly · Line · Pop (plus Other, as today's list has), the likeliest pre-selected from the
  tap (outfield → Fly, infield dirt → Ground, near home or foul ground → Pop). One
  tap changes it. Shown for Out only; sacrifices and DP/TP imply or ask it
  already (DP keeps its On the ground / Caught in the air question).
- **Sequence** readout with Undo, starting from the first fielder (the nearest
  fielder, changeable on the diagram as today).
- **SUGGESTED** plays from the shared rules; one tap records the out.
- **OR TAP FIELDERS IN ORDER** — a compact fielder grid, then **Record**.

A play that still needs an answer asks it next: the sacrifice question when a
sacrifice is possible (still gated on fewer than 2 outs), the runner for a double
play. This replaces, for batted outs, today's separate Groundout/Flyout list and
the separate throw step (`ThrowSequenceModal`).

Hits and errors keep the pop-up as it is (location and first fielder only).

**Hit location off** (no pop-up): the same pieces in a sheet without the diagram.
Nothing is pre-selected; suggestions appear once the first fielder is tapped.
**Skip** in the pop-up keeps today's meaning (no location recorded) and continues
to the sheet without the diagram.

### 2. Runner outs: same layout, own sheet

The Caught Stealing sheet's layout (sequence, suggestions, grid, Record), as one
shared component, for:

- a runner thrown out on a hit (the putout step, seeded with the batted ball's
  first fielder; an unconfirmed seed still records nothing, as today),
- **Runner Out**,
- **Caught Stealing** (today's sheet, moved onto the component).

Suggested plays record in one tap here too. Recording with no sequence stays
allowed where it is today (caught stealing, runner out).

### 3. Suggestion rules (`packages/shared/src/rules/`)

One pure function returning ranked sequences for a play, from the kind of play,
kind of out, first fielder and the base involved. Initial table:

| Play | Suggested |
|---|---|
| Groundout | fielder to first: 6-3, 4-3, 5-3, 1-3, 2-3; first baseman 3U, then 3-1 |
| Fly / line / pop out | the catch by the first fielder (F8, L6, P4) |
| Sac bunt | 1-3, 2-3, 5-3, 3-4 |
| Sac fly | the catch by the first fielder |
| Ground-ball double play | 6-4-3, 4-6-3, 5-4-3, 1-6-3, 3-6-3, led by the first fielder |
| Runner thrown out on a hit | outfielder to the base (7-2, 9-5), and the relay (8-6-2) |
| Caught stealing / Runner out | per base: 2-4, 2-6 at 2nd; 2-5, 2-6 at 3rd; 2, 1-2 at home |

Triple plays, and double plays caught in the air (the runner is only known after the pop-up), get no suggestion beyond the ground-ball ones (grid only). The table is a builder's starting
point; the function's tests pin it.

### 4. Kind-of-out pre-selection

Pure function from the spray point to the likeliest kind (in the shared batted-ball
rules, beside `nearestFielder`). Thresholds are the builder's call, tested against
`FIELDER_SPRAY_POSITIONS`.

### 5. Advance button

The On Base panel row becomes **Advance · Caught · Pickoff**. Tapping a runner on
the diamond (`BaserunnerDisplay`) opens the same Advance sheet in place of its
Stolen Base / Advance on Wild Pitch / Advance on Passed Ball buttons.

Advance lists the reason first: **Stolen base**, **Wild pitch**, **Passed ball**,
**On the throw**, **On an error** (then which fielder). Tapping a reason records
the runner moving up one base at once (`STOLEN_BASE`, or `BASERUNNER_ADVANCE`
with reason `wild_pitch` / `passed_ball` / `on_play` / `error` + `errorBy`; home
also records the `SCORE`, as today). The sheet then offers **Went farther?** with
the empty bases beyond (and Home), each recording one more advance with the same
reason, or **Done**. A steal is always one base, so Went farther? is not offered
after one: an extra base on the overthrow is a second Advance, On an error.

The Runners sheet's Wild Pitch / Passed Ball (every runner) is unchanged.

## Decisions

- Suggestions in the field pop-up rather than a separate sheet — user's choice.
- Kind of out kept, pre-selected — user's choice (not inferred from the sequence).
- Suggested plays record in one tap; hand-built sequences end with Record — user's
  choice.
- Advance: reason first, one base at once, farther offered after — user's choice.
  Consequence: 1st → 3rd shows as two play-feed lines.
- "On the throw" and "On an error" are separate reasons — user's choice.

## Left to the builder

- An unlinked `BASERUNNER_ADVANCE` with reason `on_play` must replay and count as
  a plain move (`deriveGameState`, line score, batting and pitching stats, play
  feed, MaxPreps); check every reader that treats `on_play` as linked.
- Credit `errorBy` on `BASERUNNER_ADVANCE` (reason `error`) as an error in
  `fielding-stats`; play-feed text names the error ("to 3rd on E6").
- Fit the pop-up on small phones (scroll inside the sheet; the diagram may shrink
  once the ball is placed).
- Keep the play recorded identically to today: same events and payload fields
  (`outType`, `trajectory`, `fieldingSequence`, spray keys).

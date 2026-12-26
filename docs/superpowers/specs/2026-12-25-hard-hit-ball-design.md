# Hard Hit Ball: Yes / No in the scorers — design

Date: 2026-12-25. Status: awaiting approval. Size: small change.
Scope: web scorer and corrections (`apps/web`), mobile scorer (`apps/mobile`),
batting stats (`@baseball/shared`).

## Why

HHB, HHB% and part of QAB are guessed today (`isHardHit`): line drives, deep fly
balls and home runs. The phone records no trajectory on a hit, so a hard single,
double or triple scored there never counts. The scorer saw the ball; let them say.

## Goals

- A **Hard Hit Ball?** Yes / No row on the same selector as the Ground / Fly options.
- The scorer's answer beats the guess, both ways.

Non-goals: hard-hit stats for opponents or pitchers; showing the answer in the
play feed; a league or game setting.

Anti-goals: an extra required tap; any change to the stats of games already scored.

## Approaches

1. **On the In play / result sheet**, beside 1B / 2B / HR. Rejected by Chance: it
   belongs with the ground ball / fly ball options.
2. **Only where those options already show.** On the phone that is outs only, so
   hard hits there still wouldn't count.
3. **With those options, plus the phone's field pop-up for hits and errors.**
   Picked by Chance.

## Design

**The row.** Neither button starts selected; tapping the selected one clears it.
It never blocks recording and resets on every play and on Cancel.

**Web scorer** (`ScoringBoard.tsx`, "How was it hit?"): above Ground Ball / Line
Drive / Fly Ball, because tapping one of those moves on. The answer survives the
later steps (fielders, sacrifice, runners) and going back.

**Web play corrections** (`GameHistoryTree.tsx`): the same row on its "How was it
hit?" steps. Otherwise re-entering a play would silently lose the answer.

**Phone**
- Outs: directly under Ground · Fly · Line · Pop · Other, in the field pop-up
  (`FieldLocationModal`) and in the sheet used with no location (`PlaySequenceSheet`).
- Hits, errors, fielder's choice, sac fly, double and triple plays: in the field
  pop-up, under the diagram. Skip keeps an answer already given.
- With hit location off there is no pop-up on a hit or error, so those aren't
  asked. Outs still are.

**Not shown** for a home run (always hard hit), a sacrifice bunt, or, as today,
hit by pitch and catcher's interference.

**Data.** Optional `hardHit?: boolean` in the event payload, written only when
answered. No migration, and readers that don't know it ignore it.

**Stats** (`batting-stats.ts`). `hardHit` true or false decides; absent uses
today's rule. A Yes also earns the QAB a hard-hit ball earns today. Double and
triple plays aren't counted as batted balls today; one with an answer counts as a
batted ball (and as hard hit on Yes), an unanswered one stays as it is.

## Builder's calls (not discussed)

The corrections screens, the home run and sac bunt exclusions, the double/triple
play rule, and leaving hits unasked when hit location is off.

## Tests

Shared: Yes and No override the guess on hits, outs, errors, fielder's choice, sac
flies and double/triple plays; no answer gives today's numbers. Mobile and web: the
answer reaches the recorded event, is left out when blank, and never carries over to
the next play.

## Release

Deploy the web before or with the mobile build: stats are computed there. Mobile
needs a new build but no new native module. Update the glossary in `CLAUDE.md`.

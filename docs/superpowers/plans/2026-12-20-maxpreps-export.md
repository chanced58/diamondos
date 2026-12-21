# MaxPreps Export Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Executed natively in one session.

**Goal:** A coach on a plan with MaxPreps export downloads a correct `import.txt` for a finished game.

**Architecture:** A pure builder in `@baseball/shared` turns stat lines into the file. A web service
loads the box score's stats, authorizes, and builds one file or a season ZIP. Routes and two pages
sit on top. The stat errors are fixed in the shared reducers, not in the export.

**Spec:** docs/superpowers/specs/2026-12-20-maxpreps-export-design.md

## Global Constraints

- File: `.txt`, pipe-delimited, `Jersey` first, MaxPreps' exact field names, always named `import.txt`.
- Gate: coach roles or platform admin, then `Feature.MAXPREPS_EXPORT` ("This team's plan doesn't include MaxPreps export.").
- Themed classes only; no pricing, billing or mobile files.

## Review Focus

- A game whose opponent batters weren't tracked: pitch count and walks still right.
- A player with no jersey, or two players with one number: named, never silently dropped.
- An imported GameChanger game: pitch counts present, no zeros for what wasn't recorded.
- A paired league game: the reading team's players, not the scoring team's.
- A season where one game can't be exported: the ZIP still downloads and the page names that game.

## Tasks

1. **Pitching** (`packages/shared/src/utils/pitching-stats.ts`): outs on the bases and triple plays
   credit `inningsPitchedOuts`; opponent batters who walk, are hit, or reach on interference or a
   dropped third strike are placed on base; pitches count without a batter id. Tests in
   `__tests__/pitching-stats-outs-and-runs.test.ts`.
2. **Fielding** (`fielding-stats.ts`, web `game-stats/derive.ts`): `FieldingLineupContext.forOpponent`;
   substitutions follow `deriveDefensiveLineup`; `computeFieldingStats` becomes a view of
   `deriveFieldingStats`. Pickoff and rundown outs credited from their throw sequence.
3. **Loader** (`load-game-stats.ts`): runners who only score stay in `ourBatting`; players who left the
   team are named; imported steals count; `bundle.importedPitching`.
4. **Builder** (`packages/shared/src/integrations/maxpreps/`): `buildMaxPrepsFile(players, { supplierId })`
   -> `{ text, missingJersey, duplicateJerseys }`.
5. **Services** (`lib/services/games/maxpreps-export.ts`): `loadMaxPrepsGame`, `buildMaxPrepsGameFile`,
   `loadMaxPrepsSeason`, `buildMaxPrepsSeasonZip`; routes `/api/games/[gameId]/export/maxpreps` and
   `/api/teams/[teamId]/export/maxpreps?seasonId=`.
6. **Pages**: `/games/[gameId]/maxpreps`, `/teams/[teamId]/export/maxpreps`, links from the game page and
   Integrations, hidden without the feature.
7. **Remove** `supabase/functions/maxpreps-export` and its copy checks; update CLAUDE.md and docs.

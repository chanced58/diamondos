# MaxPreps export

Status: approved 2026-12-20, with the pitching fixes added below the same day.

## Intent

MaxPreps export is sold on Starter and Pro, but no screen offers it. A coach should be able to
download a file for a finished game, upload it to MaxPreps and see the right numbers there,
before self-serve billing opens.

## What is wrong today

Checked on 2026-12-20 against MaxPreps' own specification
(https://www.maxpreps.com/utility/stat_import/field_specs.aspx, Baseball / Boys field list) and by
running the export's stat code and the app's on the same event logs.

**The file.** Neither output of `supabase/functions/maxpreps-export` is a format MaxPreps
documents. MaxPreps takes a `.txt` file, pipe-delimited, with `Jersey` first and its exact field
names (`AtBats`, `RunsBattedIn`). The function writes a tab-separated report with `#` comment
lines and columns named `AB`, `RBI`, or an XML layout of its own. It has batting only: no
pitching, pitch counts or fielding. It is not deployed in production.

**The numbers.** The function keeps its own copy of the batting code, which has drifted:

| Case | Export | App's batting code |
|---|---|---|
| Game reset and scored again | counts both versions | only the last |
| Pinch or courtesy runner scores | run to the replaced player | run to the runner |
| Game imported from GameChanger | empty | full lines |
| Play with no batter recorded | dropped, or an "unknown-batter" line | the due batter |
| Play voided by sequence number | still counted | removed |
| Batter's double play | same | same |
| League game the other team scored | empty (from reading the code) | read from their book |

**The box score.** Three errors are in the app's own box score, so matching it isn't enough:

- Fielding (`computeFieldingStats`): the middle fielder gets no putout on a 6-4-3 double play
  (same on triple plays); no credit for an automatic out, a dropped third strike thrown to first
  or a runner thrown out on the bases; a caught stealing always gives the catcher the putout. The
  shared `deriveFieldingStats` gets these right, but no screen uses it, and it misses a
  substitution that names no position.
- A runner who scores without batting is left out, so the players' runs don't add up.
- A player who has since left the team is left out, except in imported games.

## Approaches

1. **Build the file in the web app from the box score's loader (proposed).** `loadGameStats`
   already handles resets, corrections, imports and paired league games, and the Home Team export
   already works this way. One stat calculation; no edge function to deploy.
2. **Fix the edge function.** Deno can't import `@baseball/shared`, so batting, pitching and
   fielding would all need hand-kept copies. That is what drifted.
3. **Send stats to MaxPreps directly.** MaxPreps documents only file import for stat partners.

## Design

**File** (`packages/shared/src/integrations/maxpreps/`, pure): one `import.txt` per game, our
team only, one line per player.

- Batting: AtBats, Runs, Singles, Doubles, Triples, HomeRuns, Hits, RunsBattedIn, SacrificeFly,
  SacrificeBunt, BaseOnBalls, StruckOut, HitByPitch, StolenBase, StolenBaseAttempts.
- Fielding: PutOuts, Assists, Errors.
- Pitching: Appearances, InningsPitched and PartialInningPitched (whole innings and leftover
  outs), BattersFaced, RunsAgainst, EarnedRuns, HitsAgainst, BaseOnBallsAgainst,
  BattersStruckOut, HitBatter, WildPitches, NumberOfPitches.
- A player who didn't pitch has blank pitching values; a column nobody has is left out. Imported
  games take pitch counts from the import.
- Win, loss and save aren't recorded in InningLink, so the coach adds them on MaxPreps.
- The name is always `import.txt`: another stats vendor reports MaxPreps now requires it.
- `MAXPREPS_STAT_SUPPLIER_ID` (optional): when set, it is the first line, crediting InningLink.
  MaxPreps' sample shows a file without it is valid.

**Who:** head coaches, assistant coaches, athletic directors and platform admins, on a team with
`Feature.MAXPREPS_EXPORT`. The service checks both; the screens hide it.

**Screens (web):**

- Finished game page: **Export to MaxPreps** opens a page with any problems, a Download button
  and the upload steps.
- Team Admin → Integrations: a MaxPreps card opens the season's finished games, each with a
  download, and **Download all**, a ZIP with a folder per game (`2027-03-14-vs-eagles/import.txt`).
  MaxPreps takes stats one game at a time, so there is no single season file.

**Problems shown before downloading:** players with no jersey number are named and left out
(MaxPreps matches on jersey). So is a player whose number someone else on the team wears now, since
his stats would go to the new wearer; the page names both, and the coach enters his by hand. Two players with one number, a game that isn't finished and a game
with no player stats are refused with the reason; Download all leaves those games out and the
page says which.

**Box score fixes**, in the shared loader so the web page, the phone and both exports agree: the
three errors above.

**Pitching fixes** (added after approval, decided with the product owner): the shared
`derivePitchingStats` had errors the export would have sent to MaxPreps. A walked, hit or
interfered-with opponent who scored was not charged to the pitcher; outs on the bases (caught
stealing, pickoff, rundown, runner thrown out) and triple plays did not count toward innings; and
no pitches counted while the opponent's batters weren't tracked. Fixed in the shared reducer, so
ERA and innings change everywhere they are shown. Review of the PR added: a pitching change recorded
in Game History (no outgoing pitcher) goes to the side it was recorded for; a batter hit without a
recorded pitch counts as one; a fielder gets one assist on a rundown however many throws he makes;
and batters faced stay blank when a GameChanger export has no BF column (older imports stored 0).

**Removed:** the edge function, its tests and the copied-code checks. Nothing to redeploy.

## Not included

Mobile screens, opponents' stats, wins/losses/saves, doubles and triples allowed, balks and pickoffs,
sending to MaxPreps automatically, pricing or billing code.

## Risks

- **Checked with a real upload on 2026-12-21** (three players of one varsity game, comparing the
  public game page before and after). MaxPreps took the file with no message either way; 1⅓ and 4⅔
  innings read correctly from `InningsPitched` and `PartialInningPitched`, and blank pitching
  values stayed empty. A stolen base column and the season ZIP were not part of that upload.
- **An import replaces each listed player's whole line for that game.** Stats the file doesn't have
  were cleared for those players (loss, double plays, fielder's choices, left on base, balks, steals
  allowed), as were the team total adjustments; players not in the file kept theirs. The change was
  on the public page without choosing Publish & Continue. The upload steps warn about it.
- The stat entry page of a game that already had stats saved each row by itself, totaled itself and
  had no Publish & Continue button, unlike MaxPreps' and GameChanger's written steps.
- MaxPreps covers high school teams, so Starter's youth and adult customers can't use this.
- The box score fixes change fielding totals shown for past games, and the pitching fixes change
  innings, runs, ERA and pitch totals app-wide, league leaderboards included (at the next snapshot
  rebuild).
- Still not recorded or derived: an RBI on a groundout that scores a run, and inherited runners
  charged to the pitcher who put them on. Coaches can correct those on MaxPreps.

## Tests

The file's exact text; each row of the tables above through the loader; role, plan and problem
refusals; routes, ZIP contents and hidden links.

# Import rate columns (ERA, OBP, SLG, OPS, OBA) — short design

## Why

In the historical import wizard (season files and single-game files go through
the same adapter), ERA, OBP, SLG, OPS and OBA come up as "Don't import": the
Home Team adapter has no field for them, by design, because the importer stores
counting stats only and works rates out itself. A file that carries ERA but no
ER column therefore loses the pitcher's earned runs, and nothing checks the
rates a file does carry. ERA needs to be accepted from an upload.

## Goals

- Every rate column in an upload maps to a field instead of "Don't import".
- ERA can stand in for a missing ER column: the importer works out ER from ERA
  and IP, so imported pitching stays counting-based and still adds up across
  games, seasons and careers.
- Where the counts are present, each rate is checked against them and a
  mismatch is flagged on the row, like AVG and WHIP today.

## Non-goals / anti-goals

- No rate is stored. The "rate stats are never persisted" rule of
  `historical_player_game_stats` stays; no migration.
- No change to where imported history is shown (nothing reads the historical
  tables yet).
- No change to the live scorer, game export or manual results.

## Approaches

1. **Back-fill ER from ERA, check the other rates** — picked. Keeps counts as
   the single source of truth; ERA from the file is honoured when ER is missing.
2. Store the file's ERA in a new column and show it for that line — rejected:
   can't be combined into career or multi-season ERA, and breaks the stored-
   counts rule.
3. Check only — rejected: doesn't help a file that has ERA but no ER.

## Design

- **Fields** (`home-team-adapter.ts`): add `rate_era` (aliases `era`),
  `check_obp` (`obp`), `check_slg` (`slg`), `check_ops` (`ops`) and
  `check_oba` (`oba`, `baa`, `opp avg` normalized). ERA joins the pitching
  aliases, OBA too; OBP/SLG/OPS join the batting aliases. `PublishedRates`
  gains `era`, `obp`, `slg`, `ops`, `oba`. Wizard labels: "ERA (fills in ER
  when missing, else checked)", "OBP (checked, not stored)" and so on.
- **Innings basis for ERA** (my call): a source's ERA may be per 9 (the Home
  Team Online sample is: 6 ER in 6⅓ IP = 8.53) while the league's
  `statInnings` is 7. The importer infers the basis per file from rows that
  carry ER, IP and ERA (7 or 9, whichever matches; majority wins). A file with
  no such row uses the league's `statInnings`. The review shows the basis
  used ("ERA read as per 9 innings").
- **Back-fill**: a row with ERA and IP but no ER gets
  `er = round(ERA × IP / N)`. Rows with ERA but no IP can't be back-filled and
  get a row warning. A row with ER and ERA is only checked.
- **Checks** (`checkPlayerStatRow`), each only when every count it needs is
  present: ERA vs ER×N/IP (±0.011), OBP vs (H+BB+HBP)/(AB+BB+HBP+SF),
  SLG vs TB/AB, OPS vs OBP+SLG (±0.0025), OBA vs H/(BF−BB−HBP) (pitchers'
  sacrifices aren't kept, so a source that subtracts them can differ slightly;
  that is a warning, never a block). Tolerances follow the file's rounding.
- **Notes on the review**: the basis is shown as a whole-file note on the
  file's issues, alongside how many pitchers had ER filled in, so no new
  wizard UI is needed.
- **Plumbing**: `buildHistoricalImport` takes the league's `statInnings`
  (the service reads it with `loadLeagueStatInnings`).
- **Tests**: adapter mapping of the new headers; ER back-fill with 7 and 9;
  basis inference; each check passing and failing; HTO fixture round-trip.

## Left to the builder

Exact tolerance constants, warning wording, and where the basis line sits on
the review step.

# Historical import: players and teams no longer in the league

## Why

A league admin importing past seasons hit two walls in the import wizard:

1. **Players step.** A player can only be matched to players of the team their
   stats went to. A player whose old team has folded (mapped to a historical
   team) can never be matched to the record they have today on a current roster,
   so the import makes a second record and their player page splits in two. The
   same happens to a player who moved between two current teams.
2. **Teams step.** It read as "confirm the current teams": an old team whose name
   is merely similar to a current one is preselected as that current team, and
   the historical options sit at the bottom of the dropdown.

## Goals

- Any imported player can be matched to any player the league knows, while the
  team's own players stay first and the default suggestions stay safe.
- A team is never put on a current team only because its name is similar.

## Non-goals

- No database change: `fn_commit_historical_player_stats` already accepts any
  league player, anyone on the active roster of an active member team, and any
  player the league's imports know.
- No change to how team choices are stored, remembered or committed.
- No mobile screen (the import is web only).

## Approaches considered

- **Players:** (A, chosen) every player gets the whole league, team players first;
  (B) only players on historical teams get it — leaves the team-to-team move broken.
- **Teams:** (A) an explicit "Still in the league / No longer in the league" choice
  per team; (B, chosen) keep today's dropdown, stop auto-picking a current team on
  a similar name alone and show a "Similar to X — use it?" hint, with clearer labels.

## Design

### Players step (whole league)

- **League players** = the players the commit function accepts, minus guest-only
  identities: `league_players` of the league, players on the active roster of an
  active member app team, and players the league's imports know (linked in
  `player_external_ids` under the import's service, or on the league's
  `historical_player_game_stats`). Each carries a label: name, jersey, and where
  they are now (current team name, else "imported").
- `previewImportPlayers` returns the list once, as a new top-level `leaguePlayers`
  array; each player's `options` stay their team's players.
- **Suggestion order:** the player an earlier import linked them to (now looked
  up in team players *and* league players); else the one same-name player on the
  team; else the one same-name player in the whole league (new reason
  `same_name_league`, label "Same name, on {team} now — check it"); else (new).
- **UI:** each row's select keeps the team's players and (new), plus "Find another
  player in the league…". Choosing it shows a search box over `leaguePlayers`
  (name or jersey, first 20 hits) under the row; a picked league player shows in
  the select as the chosen value. A suggested league player is preselected the
  same way.
- **Commit:** a match is valid if the player is in the team's players or in the
  league players (the same loader), else "A matched player isn't in this league."

### Teams step (keep dropdown, add hints)

- `suggestTeam` keeps earlier-import and same-name suggestions. A similar-name-only
  match no longer becomes the suggestion: the team defaults to a new historical
  team with its file name, and the preview carries `similarTeam` (id, name, kind).
- The row shows "Similar to **X** in this league — Use it" (or "a historical team"),
  the same pattern as the existing same-name warning. The `similar_name` reason
  stays in the schema for older clients but is no longer produced.
- Labels: the intro says plainly that teams that no longer play go under
  Historical teams or New historical team; the "New historical team…" option
  moves to the top of the historical section, right under the league's teams.

## Left to the builder

- Exact copy, component split, and test layout follow the wizard's existing
  patterns (`ImportWizardClient.tsx`, `historical-import.ts` and its tests).
- CLAUDE.md's **HistoricalImport** entry is updated to the new matching and
  suggestion rules.

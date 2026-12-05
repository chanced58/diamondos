# Historical import: team matching

## Intent

A league admin importing past seasons (one season per upload, back to 2009 for
the first league doing it) matches every team name in the CSVs to a team in the
league, or marks it historical: a team no longer in the league. The wizard's
Teams step already does this, but it suggests only on an exact name, and its
"Historical teams" list also offers the hidden roster records of a league that
schedules its own games. The goal is suggestions good enough that the admin
mostly confirms, season after season.

## Goals

- Suggest each source team in this order, and say why:
  1. **Earlier import**: the team a completed earlier import of this league sent
     the same source name to.
  2. **Same name**: a team whose name matches ignoring case, spacing and
     punctuation (`sourceTeamKey`, today's rule).
  3. **Similar name**: exactly one clear candidate by name, e.g. "Rockford
     Tigers" for "Tigers".
  4. Otherwise **Historical**: a new historical team named as in the file.
- Offer only real choices: teams in the league, then historical teams.
- Commit accepts exactly the choices the wizard offers.

## Non-goals

- No change to player matching, the confirm-every-team rule, or how a new
  historical team is created.
- No migration and no new table.
- Not importing several seasons in one upload.

## Approaches

- **Remember + similar names (chosen).** Reuse earlier imports' choices, then
  exact, then similar names, and fix the lists. Most of the 17 seasons need no
  hand edits once the first season is matched.
- Similar names only: repeats the same corrections every season.
- List fix only: leaves exact-name matching, so renamed teams are always picked by
  hand.

## Design

**Team lists** (`loadLeagueTeams`, used by the wizard and by commit):

- *Teams in this league*: the league's `league_members` rows, both app teams
  (`team_id`, target kind `team`) and league-owned opponent-team members
  (`opponent_team_id`, target kind `opponent`). Today the opponent-team members
  are listed as historical.
- *Historical teams*: `opponent_teams` of the league with `is_historical = true`
  that are not league members.
- Never listed: league roster records (`linked_team_id` set) and any other
  league-owned opponent team that is neither a member nor historical. This also
  stops a new historical team from silently reusing a roster record of the same
  name at commit.

**Suggestions** (`suggestTeam`, preview):

- *Earlier import*: read this league's `import_batches` with status `completed`,
  newest first, and their saved `mapping.teams` (`{ sourceTeamKey, target }[]`).
  For each source key take the newest entry whose target is still offered: a
  `team` or `opponent` id in the lists above, or a `new_historical` name that now
  names a historical team (`sourceTeamKey` of the name). Entries that point
  nowhere are skipped, falling through to the next rule.
- *Similar name*: a pure function in `@baseball/shared`
  (`integrations/historical/team-matching.ts`). Names are split into words
  (lowercase, punctuation dropped, a leading "the" dropped). A candidate is
  similar when one name's words are all among the other's (at least one word of
  three or more letters in common), or when the whole names differ by at most two
  letters and are at least six long. If exactly one league team is similar, it is
  suggested; else if none is and exactly one historical team is, that one; else
  no similar suggestion.
- Each suggestion carries a `reason`: `earlier_import`, `same_name`,
  `similar_name` or `none`.

**Wizard** (Teams step): under the status badge, a line for the reason: "Matched
by an earlier import", "Same name", "Similar name, check it". The groups read
"Teams in this league" and "Historical teams (no longer in the league)", and the
new choice reads "New historical team (no longer in the league)…". Confirming
every row stays required.

**Docs**: the HistoricalImport glossary entry in `CLAUDE.md`.

## Left to the builder

- Exact copy of the reason lines.
- Reading the batches in the same request as the team lists.

## Testing

- Shared: the similar-name rule (subset, typo, ties give nothing, league team
  wins over historical, short words don't count).
- Service: list building (roster records excluded, opponent-team members as
  league teams), earlier-import precedence and stale entries falling through,
  commit refusing a roster record id.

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

- No change to the confirm-every-team rule or how a new historical team is
  created.
- No new table. (The Players part below needs a migration; the team part does
  not.)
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

## Players (added 2026-12-04)

Once the teams are confirmed, the Players step matches each player in the files
to an existing player of the team that player's team was matched to, or makes
them a new player record. The user's decisions: offer the team's players from
earlier imports plus its current roster; **(new)** creates a player record.

**Order:** Teams, then Players. The Players step is built after the teams are
confirmed (a new service call, `previewImportPlayers`, taking the preview input
plus the team map), since who is offered depends on where each team went. Going
back to Teams and changing one rebuilds the players.

**Who is offered**, per source team's destination:

- *A league app team*: its current roster (active `player_team_memberships`)
  plus every player an earlier import of this league linked to that team
  (`historical_player_game_stats.player_id` where `team_id` is the team).
- *A league-owned opponent-team member or a historical team*: every player an
  earlier import linked to it (`opponent_team_id`).
- *A new historical team*: nobody; every player is new.

**Default choice** (my call): the player an earlier import of this league linked
the same source player to (`player_external_ids`), when they're offered;
otherwise exactly one offered player with the same first and last name (jersey
breaks a tie); otherwise **(new)**. Each row says why ("Matched by an earlier
import", "Same name, check it"). The admin can pick any offered player or
(new). History only (stats under the file's name, no player) is no longer
offered.

**What (new) creates** (my calls), in the same transaction as the stat rows, so
a failed import leaves no players behind:

- *For any team*: a `players` row (first and last name and jersey from the
  file, `team_id` null, `is_active` false, `is_guest_only` false) with no
  `league_players` registration and no `player_team_memberships` row. Their team
  history is the import's stat rows (`team_id` / `opponent_team_id`), which is
  also how the next season's import offers them for that team. So they are on no
  current roster and never show in League Players, as free agents, or in guest
  pickers, and nothing else needs filtering. (Revised during planning: the
  first version registered them in the league and gave league-team players a
  past membership, which would have put every old player in the free-agent list
  and in readers of all memberships, such as league game side maps and the
  platform admin Players panel.)
- The stat writer today refuses a player not in `league_players`
  (`PLAYER_NOT_IN_LEAGUE`). It will also accept a player this league's imports
  already know: one with a `player_external_ids` link under this import's
  service, or with stat rows from an earlier import of this league.
- Every created or matched player gets a `player_external_ids` link (service
  `<platform>:<league>`), so the next season's import suggests them.
- (new) always makes a new player, even when an earlier import linked that
  source player, and the link is pointed at it (revised after review: reusing
  the linked player silently overrode the admin's choice). The commit is one
  transaction, so a failed try leaves no player behind.
- The stat writer also accepts a player on the active roster of an active team
  of the league, since a coach's single roster add registers nobody in the
  league (found in review).
- A source PlayerID that appears on two teams' lines is one person: they are
  offered both teams' players, and one decision covers all their lines.

This needs a migration: `fn_commit_historical_player_stats` (called by
`fn_commit_historical_import`) takes rows marked new and creates the players
before writing the stat rows. Undoing an import removes its stat lines; players
it created stay, as historical teams do today.

## Left to the builder

- Exact copy of the reason lines.
- Reading the batches in the same request as the team lists.

## Testing

- Shared: the similar-name rule (subset, typo, ties give nothing, league team
  wins over historical, short words don't count).
- Service: list building (roster records excluded, opponent-team members as
  league teams), earlier-import precedence and stale entries falling through,
  commit refusing a roster record id.

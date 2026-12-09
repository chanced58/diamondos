# League history player: Edit dialog

Date: 2026-12-08
Area: web, `(app)/league/admin/players` (League Players → League history tab)

## Intent

League Players' **League history** tab lists the imported players who aren't
in the league now (CLAUDE.md **LeaguePlayer**). Each row has one button,
**Add**, which registers the player. League admins cleaning up imported
history need more than that from a row: fix a misspelled or incomplete name
(a coach's "Bob"), fold a duplicate record into the right player, and
activate the player. Today the name can't be edited at all for a history
player (`updateLeaguePlayer` refuses anyone without a `league_players` row in
the league), and combining is only on the public player card.

## Goals

- The row button reads **Edit** (league admins only, as today's Add).
- **Edit** opens one dialog with three tabs: **Details · Activate · Combine**.
- **Details**: edit first and last name, jersey, primary position, bats,
  throws, date of birth and graduation year of the history player's `players`
  record. A changed name shows on the public player card
  (`/l/[slug]/player/[playerId]`) and the rest of the league pages.
- **Activate**: what Add does today (`registerHistoricalLeaguePlayer`: date of
  birth, jersey, position, free agent or a team).
- **Combine**: pick another player of the league, choose which of the two
  names the combined player uses, and combine for all seasons.

## Non-goals

- No new details on the public player card. It keeps showing name, current
  team and stats. Jersey, position, bats/throws, birth date and graduation
  year stay admin-side. (Decided: "Name only".)
- No mobile UI. The mobile app has no League history tab.
- No change to the Active tab's actions, or to the combine panel on the
  public player card (selected-season combines and undo stay there).
- Combining here is all seasons only; selected seasons stay on the card's
  panel.

## Anti-goals

- Never put a birth date or other minor-sensitive detail on a public page.
- Never edit a record another league manages: a player registered in any
  league is not a history player (the tab already excludes them), and a
  combine never renames a kept record that another league has registered.
- Never change `game_events`, imported stat rows, rosters or accounts beyond
  the `players` name and detail columns named here.

## Constraints (from the code today)

- **Names on the card come from the snapshot.** `league_player_stat_snapshot`
  copies `first_name` / `last_name` from `players` at rebuild
  (`recompute.ts`, `rebuild-imported.ts`), and the card takes the name from
  the newest line. A name change must rebuild the player's seasons in the
  league (the `rebuildSeasons` approach in `player-merges.ts`: live and/or
  import per `league_snapshot_seasons`), else it shows after the scheduled
  rebuild (every 6 hours). *(Builder-check call)* Only this league's seasons
  are rebuilt; a record with lines in another league shows the new name
  there after the scheduled rebuild. A failed rebuild still saves, with the same
  "finish updating within six hours" note and ErrorLog row as combines.
- **Combine rules** (`create_league_player_merge`, `20261214000000`): the
  record with an app account must be the kept one (`merge_source_has_account`),
  two accounts can't combine, guests can't, no cycles or season overlaps.
- **Kept player must have stats today.** `createPlayerMerge` refuses a kept
  player with no snapshot line in the league, and `listMergeCandidates`
  searches snapshot lines only. The database function has no such rule.
  A history player's most likely duplicate is a player registered this
  season who hasn't played yet, so both checks must also accept a player
  registered in the league (`league_players` row for this league, not guest
  only).
- **History membership** is the rule `listHistoricalLeaguePlayers` and
  `fn_register_historical_league_player` apply: has non-null
  `historical_player_game_stats` rows in the league, not guest-only, no
  `league_players` row in any league, no active `player_team_memberships`
  row, not combined into another player for all seasons.
- Services follow the **MobileApiLayer** shape
  (`(db, actorUserId, input) → ServiceResult`, zod schema in
  `@baseball/shared`), authorized with `authorizeLeagueStaff`
  (`requireAdmin: true`, `allowPlatformAdmin: true`).

## Approaches considered

1. **One Edit dialog with three tabs** (Details · Activate · Combine).
   Everything about the player in one place; Activate reuses today's
   history-mode form, Combine reuses the combine services plus a name
   choice. More in one component. **Picked**: it is what "an Edit button
   that lets the admin do these things" describes.
2. Edit opens a small menu; each item opens its own dialog. Simpler
   dialogs, but an extra click and an "Edit" button that is really a menu.
3. Edit opens a new page per history player. More room, but a new route and
   the admin leaves the list.

## Design

### Row and tab

- `LeagueHistoryList`: the button label **Add** → **Edit**; `onAdd` becomes
  `onEdit(playerId)`.
- `LeaguePlayersTable` opens the new `EditHistoryPlayerDialog` for that
  player. **+ Add Player → From league history** stays as it is.
- The tab's intro copy changes to say admins can edit, activate or combine.

### Details tab

- Fields: first name, last name (required), jersey (0–99 or blank), primary
  position, bats, throws, date of birth, graduation year. Blank clears.
- The dialog loads the record's current values when it opens (the list's
  `HistoricalLeaguePlayer` carries only name and jersey). Builder's call:
  a server action reading one player, or extra optional fields on the list.
- Saves through a new service `updateHistoricalLeaguePlayer`
  (`lib/services/league-admin/league-players.ts`): validates with a new
  shared schema (the `updateLeaguePlayerSchema` fields plus `leagueId`, with
  `dateOfBirth` nullable so blank clears it),
  authorizes a league admin, then calls `fn_update_historical_league_player`
  (below), which checks the history rule under the row lock and writes the
  changed columns (`not_found` "That player isn't in this league's history."
  and the existing messages for its refusals). When the name changed it
  rebuilds the seasons the player has lines in.
- A server action wraps it, as the other League Players actions do, and
  refreshes the page.

### Activate tab

- Today's history-mode fields (date of birth, jersey, position, team) with
  the button **Activate**, calling `registerHistoricalLeaguePlayer`
  unchanged. Builder's call whether to extract the shared form from
  `AddLeaguePlayerDialog` or reuse it.
- Pre-fill from the Details values loaded (jersey as today; date of birth
  and position too, now that they're read).

### Combine tab

- Search box (two letters or more) over the league's players: those with
  stats in the league (as today) **and** players registered in the league.
  Each result shows name, team(s) and seasons as the card panel does; a
  registered player with no stats shows their current team or "free agent".
  The history player itself is never offered.
- Direction is fixed: the other player is kept and the history player is the
  duplicate. *(Builder-check call)* If the history player has an app account
  (the database would refuse it as the duplicate; rare, since imported
  players never have one), the tab shows no search, only "This player has an
  app account. Activate them first, then combine the other record into them
  from their player page." Reversing the direction would make an active
  roster player the duplicate of an inactive record that stays on this tab.
  Two different accounts: refused with the existing message (the same
  account on both records is allowed, as today).
- **Which name**: two radio options, the history player's name and the other
  player's name, defaulting to the kept record's. The chosen name is written
  onto the kept record's `players` row when it differs.
  *(Builder-check call)* The rename is allowed only when the kept record is
  managed by this league: registered in this league and in no other, or a
  history player of this league. Otherwise (registered in another league, or
  a team's player this league doesn't register, such as one whose team left)
  the choice is disabled with the note "This player's record is managed
  outside this league, so their name can't be changed here." The server
  applies the same rule.
- **Combine** saves for all seasons through `fn_combine_league_history_player`
  (below: combine and rename in one transaction; refusals mapped as today),
  then one rebuild of the union of the duplicate's seasons and, when renamed,
  the kept player's seasons. Service: `combineHistoricalPlayer` in
  `player-merges.ts`.
- `createPlayerMerge` and `listMergeCandidates` accept a kept player
  registered in the league with no stats, which also helps the card panel.
- After a combine the dialog closes and the page refreshes; a history player
  combined away drops off the tab. Undo stays on the kept player's public
  card (the combine panel). Undo does not revert a rename; the confirmation
  text says so.

### Migration (decided: checks and writes run in the database)

New migration `20261218000000_edit_league_history_player.sql`, following
`20261216000001`'s precedent of checking under the `players` row lock, so
no other league can register the player between the check and the write.
Both functions are service role only, take `p_actor`, and are called by the
services after they authorize the league admin.

- `fn_update_historical_league_player(p_league_id, p_player_id, p_changes
  jsonb, p_actor)`: locks the `players` row, applies the history rule
  (`NOT_IN_LEAGUE_HISTORY`, `MERGED_INTO_PLAYER`, `REGISTERED_IN_OTHER_LEAGUE`
  as `fn_register_historical_league_player` raises them), writes only the
  keys present (null clears; first and last name may not be blank) and
  returns whether the name changed.
- `fn_combine_league_history_player(p_league_id, p_source, p_target,
  p_first_name, p_last_name, p_actor)`: locks both `players` rows (in id
  order), checks the source is a history player of the league, records the
  combine for all seasons with the same rules and HINTs as
  `create_league_player_merge` (by calling it in the same transaction), and
  when a name is given and differs, checks the kept record is managed by this
  league (HINT `rename_not_allowed`) and writes it. Returns the merge id. The
  combine and the rename are all or nothing, so the "rename failed after a
  saved combine" note above goes away.

Apply it to prod before merging (the web code calls it), add the CLAUDE.md
**Database** entry, and update `packages/database/src/types/supabase.ts`.

### Tests

- Services: `updateHistoricalLeaguePlayer` (admin only, history rule each
  way, changed columns only, rebuild only on a name change, rebuild failure
  note); the combine path (direction by account, rename written to the kept
  record, rename skipped when unchanged, refused rename for a record
  registered elsewhere, kept player registered with no stats accepted,
  rebuild season union).
- Components: the Edit label, the three tabs, Activate calling the existing
  action, the name choice and its disabled state.

### Docs

- CLAUDE.md **LeaguePlayer** and **LeaguePlayerCombine** entries: the Edit
  dialog, editing history players' details, the name choice, and kept
  players registered with no stats.

## Left to the builder

- How the dialog loads current details (above).
- Whether Activate's form is extracted or reused.
- pgTAP tests for the two functions, alongside the existing ones in
  `supabase/tests/database`.
- Exact copy beyond the strings given here.

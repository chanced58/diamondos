# Two-page team creation

**Status:** waiting for approval. **Platform:** web only. **Size:** a project.

## Why

Admins create a team first and often learn the player list later. Today, adding 15 players means opening a form 15 times. League admins have no roster link for some teams.

## Goals

- Page 1 saves the team. Page 2 adds its players.
- Page 2 can be skipped and opened again later.
- Admins can type, paste from a spreadsheet, or upload a CSV file.
- Players added to a team in a league also join the league's player list.
- Real teams and opponent teams get the same page.

## Not included

- Mobile screens.
- Excel files (`.xlsx`). Admins can paste from Excel or save it as CSV.
- Editing or removing players on page 2. Existing pages do that.
- Emails, phone numbers and app invitations. Uploading a file must never send invitations by surprise.
- Historical stats import.
- A roster step in the league setup wizard, which creates many teams at once.

## What the admin sees

```
Add players to Riverside Falcons            Step 2 of 2

[ Upload CSV ]  or paste rows from a spreadsheet

  First *   Last *   #    Position   Bats   Throws   Grad year
  [Sam   ]  [Lee  ]  [7 ] [SS  v]    [R v]  [R v]    [2028]  x
  [      ]  [     ]  [  ] [    v]    [  v]  [  v]    [    ]  x
  + Add row

[ Save 1 player ]   Skip for now
```

"Step 2 of 2" and "Skip for now" show only right after creating a team. Later, the page shows "Cancel" instead.

| Team created from | Page 2 opens | After save or skip |
|---|---|---|
| Create Team page | Automatically | Team roster |
| League Admin, league schedules games | Automatically | League Admin |
| League Admin, opponent team | Automatically | That opponent team's roster |
| League setup wizard | No | League Admin, as today |

On League Admin, admins get a roster link on every team's name. Managers keep plain text for real teams.

## Rules

**Who can use it**
- Real team: anyone who can manage its roster today (`getRosterAccess`).
- Opponent team: that league's admins, as today.
- The server checks this when the page opens and again on save.

**Rows**
- First and last name are required. Blank rows are ignored.
- Limit: 100 players per save and 1 MB per file.
- Real team: jersey is 0-99 and can't be taken by an active player on the team.
- Opponent team: jersey rules stay as loose as today. No graduation year column. Throws is left or right only.
- A jersey repeated in the table is an error for real teams and a warning for opponent teams.
- A name repeated in the table or already on the team is a warning. The admin must tick "Add anyway".

**Pasting and files**
- They fill the table; nothing saves until the admin clicks Save.
- A header row is matched by common names ("First", "Player", "No.", "Pos"). Without one, columns are read in the order shown.
- One name column is split at the last space; "Lee, Sam" is read as last, first.
- Unknown columns are ignored and listed. An unreadable value leaves its cell blank with a warning.

**Saving**
- All players save, or none do. Errors appear next to their rows, and typed data stays.
- A retry of the same save can't add players twice: each page load creates player ids, reused on retry.

**League player list**
- New real-team players join the list of every league where the team is active, and the initial assignment is recorded in transfer history.
- The single "Add player" form stays unchanged. Opponent players don't use this list.

## Approaches

1. **One shared page with one all-or-nothing database save (picked).** Clean retries and no half-saved rosters. Needs a database migration.
2. **Save players one by one with today's code.** No migration, but a failure can leave half a roster and unclear retries.
3. **Put players on the create-team form.** One page, but roster mistakes block the team, and skipping is less clear.

Claude picked 1 from the agreed answers; approval of this document confirms it.

## How it is built

- **Table:** shared `RosterEntryTable` component, plus a pure parser in `@baseball/shared` for pasted text and CSV, handling quotes, commas, tabs and a byte-order mark.
- **Pages:** `/teams/[teamId]/roster/add`, `/league/admin/teams/[teamId]` (roster list), `/league/admin/teams/[teamId]/add`, `/league/admin/opponent-teams/[opponentTeamId]/add`.
- **Why league pages:** visiting `/teams/*` changes the user's active team, and the team roster page hides "Add" from league admins who aren't coaches. League pages avoid both.
- **Services:** `addRosterPlayers` and `addOpponentRosterPlayers` validate, authorize and call the database.
- **Database:** `add_roster_players` and `add_opponent_roster_players`, callable by the service role only. Each runs in one transaction and treats an already-saved identical set of ids as success; a reused id with a different team is refused. A taken jersey answers `conflict` naming the row.
- **Opponent safety:** only league-owned opponent teams that aren't linked to a real team and aren't historical. Linked roster records are kept in step by the database and must not be edited here.
- **Create actions:** return the new id so the browser can open page 2.

## Failures

| Problem | Result |
|---|---|
| Team saves, page 2 fails to load | Team still exists; roster link reopens page 2 |
| Jersey taken meanwhile | Nothing saves; that row is marked |
| Team removed or access lost | Nothing saves; clear message |
| Connection lost | Data stays in the table; retry is safe |
| Leaving with unsaved rows | Browser warns first |

## Tests

- Parser: headers, no headers, quotes, tabs, name splitting, bad values, limits.
- Services: every role, both team kinds, conflicts, refused linked teams.
- Database: all-or-nothing, retries, league list, transfer row, service role only.
- Pages: save, skip, warnings, links, and each redirect.

Apply the migration before deploying the web code. Update the glossary in `CLAUDE.md`.

## Left to the builder

Exact wording, header synonyms and visual styling, following existing admin pages and dark mode rules.

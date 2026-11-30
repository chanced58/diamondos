# League scheduler and playing fields — design

Date: 2026-11-29
Status: awaiting approval

## Intent

A league admin today adds league games one at a time, and a game's venue is a
typed name with no address. This project gives league and organization admins:

1. **Playing fields** saved as records (name, park, address, map point, time
   zone) that a league game is assigned to.
2. **A schedule builder** that fills a season from a few settings: which days
   of the week are played, which fields are used and when they are open, and
   how often teams meet (balanced, or weighted toward a team's own division).

It applies to leagues that schedule their own games (`leagues.schedules_games`),
which every organization league is.

## Decisions made by Chance

| Question | Decision |
|---|---|
| Who owns a field | A league inside an organization uses the organization's fields, shared by all its leagues, and one field can't hold two games at once across those leagues. A standalone league owns its own fields. |
| How game times are decided | Per field and day of week the admin sets an open window (Sat 9:00–17:00) and one game length; the scheduler works out start times. |
| What "division weighted" means | Two numbers: games against each team in the same division, and games against each team in other divisions. Balanced is one number for everyone. |
| What running it does | It makes a draft. The admin reviews, adjusts and re-runs; teams see nothing until the admin publishes, which creates the real league games. |
| Doubleheaders | A team with a doubleheader plays two different opponents that day, and the doubleheader falls to a different team each week. |
| Which season | The admin picks the draft's season; next season can be built while this one is live. |

Everything below that is not in this table is my call and is marked so where it
matters.

## Goals

- Fields are records with an address and coordinates; a league game points at one.
- A field cannot be double-booked, by the scheduler or by hand, in one league or
  across an organization's leagues.
- A season's schedule can be produced in minutes, with every team's game count,
  home/away split and opponent counts visible before anything is published.
- Publishing is all-or-nothing.
- Phones show the field's name for a league game without a new app build.

## Non-goals

- Playoffs and brackets.
- Team requests ("we can't play 14 June"), umpires, travel distance.
- Automatic rescheduling of rainouts; a "postponed" status.
- A schedule builder or field manager in the mobile app (web only; the mobile
  create-league-game route accepts a field id so it stays in step).
- Changing team-owned Facilities (cages, gyms, practice bookings). They stay
  separate: a different owner and a different purpose.
- Fields for team-created (non-league) games, practices and events.

## Anti-goals

- A published schedule that silently drops matchups it couldn't fit. Whatever
  doesn't fit is listed, by name, before publish.
- A half-published schedule.
- A league admin in one organization league being able to break another
  league's games (deleting a shared field in use).

## What exists today (constraints)

- `league_games` has `venue_name text` only: no address, coordinates, field or
  length. Each league game has two team `games` rows; only `venue_name` is
  copied to them, although `games` has `address`, `latitude`, `longitude`,
  `place_id`.
- The League Games form uses a plain text venue box and a typed time zone box.
  Team game forms already use `AddressAutocomplete` and derive the zone from the
  venue (`resolveGameTimeZone`).
- `createLeagueGame` is several inserts with a hand-written rollback, admin
  only, and reads the season from `leagues.current_season` (a text label; there
  is no league season record with dates).
- No overlap check exists for any game. The only one in the database is the
  `facility_bookings` exclusion constraint, which is the model to copy.
- Migration `20260801000004` created `league_fields`,
  `league_schedule_templates` and `league_schedule_slots`. No code reads or
  writes them, and the shared-league-game spec says the builder may replace them.
- The mobile database mirrors `games.venue_name` and `time_zone` only. Adding a
  mirrored column needs a WatermelonDB migration.
- Divisions: one `division_id` per `league_members` row, nullable.

## Approaches

**A. Fields as records plus a draft-then-publish builder with a pure generator
(chosen).** New `playing_fields` table; `league_games.field_id`; a pure
`generateLeagueSchedule` function in `@baseball/shared`; drafts stored in two
tables; publish through one database function. The generator is testable
without a database, the draft is editable game by game, and the booking rule
lives in the database so no path can skip it.

**B. Reuse the unused `league_fields` / `league_schedule_templates` /
`league_schedule_slots` tables.** No new tables, but they have no address or
coordinates, are owned by a league only (no organization sharing), and their
slots duplicate what `league_games` became. Reshaping them costs as much as
replacing them and leaves misleading names. Rejected; A drops them.

**C. Extend team Facilities to league and organization owners.** One "place"
concept, but Facilities are team-owned practice resources with RLS built around
`is_coach(team_id)`, no address, and bookings tied to practices. Widening them
changes working team features for no gain here. Rejected.

**D. Generate and create games in one step, no draft.** Less to build, but
Chance chose review-before-publish, and correcting forty live games one at a
time is the failure this avoids. Rejected.

## Design

### 1. Playing fields

Table `playing_fields`:

| Column | Notes |
|---|---|
| `id` | |
| `organization_id` / `league_id` | exactly one set (check constraint): the owner |
| `name` | "Field 2"; unique per owner among active fields, case-insensitive |
| `park_name` | optional, "Riverside Park" |
| `address`, `latitude`, `longitude`, `place_id` | from `AddressAutocomplete`; address typed by hand is allowed without coordinates |
| `time_zone` | from the coordinates (`tz-lookup`), else the admin's browser zone; required |
| `notes` | optional (parking, lights) |
| `is_active` | fields are deactivated, never deleted |
| `created_by`, timestamps | |

The display name everywhere is `park_name – name` when a park is set, else `name`.

**Owner rule.** The fields a league uses are its organization's when
`leagues.organization_id` is set, otherwise its own. One helper answers "which
fields can this league use" and every read goes through it.

**Who manages (my call).** A league admin of a league that can use a field may
add, edit and deactivate it; that includes organization admins through their
derived seat. League managers read. Deactivating is refused while the field has
a scheduled future game in any league; the answer names how many. Services run
with the service role and authorize with the existing `authorizeLeagueStaff`;
RLS grants read to league staff of a league that can use the field and no
client writes.

**Attach / detach (my call).** When a league joins an organization its fields
become the organization's (owner switched in the same trigger that syncs seats;
a name clash gets the league's name appended). When a league leaves, the fields
stay with the organization. Detaching is refused while the league has scheduled
future games on organization fields ("move or cancel them first"), so a field
is never left double-bookable; its past games keep their venue text and address
and lose the field link.

**Screens.** `League admin → Fields` (`/league/admin/fields`): list, add, edit,
deactivate; in an organization league the heading says the fields are shared
with the organization's other leagues. The organization page gets a Fields card
with the same list and form.

```
Fields                                             [+ Add field]
Shared with every league in Metro Adult Baseball
─────────────────────────────────────────────────────────────
Riverside Park – Field 1   1200 River Rd, Tulsa   Central   Edit
Riverside Park – Field 2   1200 River Rd, Tulsa   Central   Edit
Eastside HS                4100 E 21st St, Tulsa  Central   Edit
```

### 2. A league game on a field

`league_games` gains:

- `field_id uuid references playing_fields on delete set null`
- `duration_minutes int not null default 120` (my call on the default; the
  form and the builder set it)
- `ends_at timestamptz`, kept equal to `scheduled_at + duration` by a trigger

and an exclusion constraint, as on `facility_bookings`: no two rows with the
same `field_id` and overlapping `[scheduled_at, ends_at)` where `field_id is
not null and status <> 'cancelled'`. Because fields are shared, this covers
every league in an organization. Services map the violation to a `conflict`
answer: "Riverside Park – Field 1 already has a game at that time."

A second check, in the service and the publish function (not a constraint): a
team can't have two non-cancelled league games that overlap. Hand edits get a
`conflict` answer.

**Writing a game.** `createLeagueGame` / `updateLeagueGame` accept `fieldId`
(optional) and `durationMinutes`. With a field: the game's `time_zone` is the
field's, and `venue_name` (display name), `address`, `latitude`, `longitude`,
`place_id` are copied onto the league game's two team `games` rows, so phones
show the field name through the column they already mirror and no WatermelonDB
change is needed. `league_games.venue_name` keeps the display name too.

**Typed venues stay possible (my call).** The form's venue control becomes a
field picker with "Other (type a venue)" last, for a one-off game at a park the
league doesn't keep. Existing games with typed venues are untouched. Update can
now clear a venue or field.

**Editing a field** rewrites the copied venue text and address on its
scheduled, not-started games; completed and cancelled games keep what they had.
If the edit changes the field's time zone, those games keep their local clock
time (a 9:00 game stays 9:00), so their stored instants move; if that would
create a field or team overlap the field edit is refused (my call).

The League Games form loses the typed time zone box: the zone comes from the
field, else the browser.

### 3. Schedule settings

One form at `League admin → Schedule` (`/league/admin/schedule`), saved with
the draft so a re-run starts from the last settings:

- **Season**: a name, defaulting to `leagues.current_season`, plus first and
  last day. The draft stores the name; publish writes it to
  `league_games.season` and never changes `leagues.current_season`. "Existing
  games" below means games with the draft's season name. League Games gets a
  season filter (current season by default) so a future season's games can be
  found (my call).
- **Days played**: checkboxes Mon–Sun.
- **Fields and hours**: for each field chosen, an open window per day played
  (blank = not available that day). Windows belong to the league's settings,
  not the field, so two leagues can split one field's Saturday.
- **Game length**: minutes, one value. Start times are packed from the window's
  opening, back to back; a game must end by the window's close.
- **Dates off**: individual dates with no games (holidays).
- **Matchups**: Balanced (games against each opponent: N) or Division weighted
  (same division: N, other divisions: M; M may be 0).
- **Limits**: one game per team per day, with an **Allow doubleheaders**
  toggle: a team may then play two games in a day, against two different
  opponents, never the same one twice. An optional maximum games per team per
  week (my call).

Teams are the league's active members with a real team. In weighted mode a
team with no division counts as "other division" to everyone. Weighted mode is
unavailable, with the reason shown, when the league has fewer than two
divisions.

### 4. The generator

`generateLeagueSchedule(input)` in `@baseball/shared`: pure, deterministic for
the same input (seeded), no database. Input: teams with divisions, settings,
and the **already-booked** list (every non-cancelled league game in the season
for these teams, and every non-cancelled game from any league on the chosen
fields in the date range). Output: placed games (home, away, field, start),
**unplaced matchups**, and warnings.

Rules it must hold (hard):

- no two games on a field overlap, counting already-booked games;
- no team plays overlapping games; the per-day and per-week limits hold;
- only inside windows, on days played, not on dates off;
- every start time is in the field's time zone.

What it aims for (soft, in this order):

1. place every required matchup; existing games in the season count toward the
   required number, so running it mid-season fills what is missing (my call);
2. spread each team's games evenly across the season, and repeat meetings of
   the same pair far apart;
3. even home and away per team (within one), and alternate home between
   repeat meetings;
4. with doubleheaders allowed: use them only when needed to fit the matchups,
   give every team the same number (within one), never the same team in
   consecutive weeks while another team has had fewer, and put a team's two
   games in consecutive slots at the same park where possible (the last is my
   call);
5. spread each team across fields and across early and late slots.

The draft's team table shows each team's doubleheader count.

How (left to the builder, suggested): round-robin rounds by the circle method
per required meeting, then greedy placement of rounds into chronological slots
with the soft goals as a score. It must finish in well under a second for 30
teams and 300 games.

### 5. Drafts

- `league_schedule_drafts`: league, season label, settings (jsonb, validated by
  a shared zod schema), status `draft` / `published` / `discarded`, who and when.
  One open draft per league.
- `league_schedule_draft_games`: draft, home, away, field, start, length.

Draft games book nothing: they are not in `league_games`, so teams and other
leagues don't see them. The draft screen re-checks against live games each time
it loads and at publish.

```
Schedule — Spring 2027 draft                  [Re-run] [Discard] [Publish 84 games]
⚠ 3 matchups could not be placed    ⚠ 1 game now clashes with a booked field
────────────────────────────────────────────────────────────────────────────
Team        Games  Home  Away   In-div  Cross-div
Aces          12     6     6       8        4
Bandits       12     6     6       8        4
Cubs          11     5     6       7        4   ← short 1
────────────────────────────────────────────────────────────────────────────
Sat 3 Apr
  9:00   Riverside – Field 1   Aces @ Bandits          [Edit] [Remove]
  9:00   Riverside – Field 2   Cubs @ Dukes            [Edit] [Remove]
 11:15   Riverside – Field 1   Eagles @ Foxes          [Edit] [Remove]
Not placed
  Cubs vs Eagles (cross-division)                      [Place]
```

The admin can edit a draft game (date, time, field, swap home and away), remove
it, add one, and place an unplaced matchup. A hand edit is refused only for
what a live game would be refused for: a field overlap or a team overlap. An
edit that breaks a setting (outside a window, a day not played, a date off,
over a limit) is allowed and flagged on that game, so a Wednesday make-up can
be placed by hand; publish does not reject flagged games (my call). **Re-run** replaces the draft's games
from the current settings after a confirmation, since hand edits are lost (my
call: no "locked" games in this version).

### 6. Publish

`publishLeagueSchedule` (league admin only): re-validates every draft game
against live data, ensures each team's season row exists, then calls one
database function that inserts every `league_games` row and its two `games`
rows in a single transaction. Any conflict (a field booked meanwhile by another
league) aborts the whole publish and the screen shows which games clash. On
success the draft is `published` and the games are ordinary league games,
edited and cancelled from League Games as today.

`createLeagueGame` is moved onto the same database function for a single game,
so there is one way a league game is created and the hand-written rollback goes
(my call; it is the smaller risk than keeping two paths).

No push notification is sent on publish (my call): games appear on team
schedules at the next sync, as hand-created league games do today.

### 7. Cleanup

Drop `league_fields`, `league_schedule_templates`, `league_schedule_slots`
after confirming in production that they hold no rows. If any hold rows, stop
and ask.

## Left to the builder

- Exact migration split, index choices, the trigger vs. service write of
  `ends_at`, and the publish function's signature.
- The generator's internals and scoring weights, within the rules above.
- Form layout details and component reuse; theming follows CLAUDE.md.
- Whether draft editing is inline or in a dialog.
- Tests: generator unit tests (hard rules as property-style checks, soft goals
  on fixed cases), service tests, pgTAP for the exclusion constraint, the owner
  rule and the publish function.
- CLAUDE.md glossary entries (PlayingField, ScheduleDraft) and regenerated
  database types.

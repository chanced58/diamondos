# My Profile in the mobile app, and a shorter More tab — design

Date: 2026-12-27. Status: awaiting approval. Size: medium (web API + mobile; no migration, no new native module).

## Why

A player has a profile on the web (My Profile: the recruiting page) and no sign of it in the
app. Meanwhile their More tab lists League, Tournaments and Facilities, which are not for them.

## Goals

- A player opens, edits, publishes and shares their profile in the app.
- Players and parents don't see League, Tournaments or Facilities in More.

Non-goals: uploading photos or managing highlight videos on the phone (these open the web);
a parent editing a child's profile on the phone (stays on the web); who may see a published
page; buying Player Pro; removing the three screens themselves.

Anti-goals: coaches or staff losing a row; a failed load reading as "you have no profile" or
"not on your plan"; the phone and web saving under different rules.

## Decided by Chance

- The three rows are hidden for **players and parents**; coaches and team staff keep them.
- The profile is **view and edit details**; photos and videos open the web.

## Approaches

1. **Native screen over new `/api/m/v1` routes, sharing one service with the web.** Picked: it is
   how every other mobile feature works, and it is the only one that gives real in-app editing.
2. **Open the web page inside the app.** Least code, but the player would sign in a second time.
3. **Read and write the tables directly from the phone.** Would copy the Player Pro, handle and
   visibility rules into the app; the repo's data access rule forbids that.

## Design

### More tab

- A **My Profile** row is the first thing on the tab, in its own section, for anyone who is a
  player on any of their teams (a coach who also plays gets it too).
- League, Tournaments and Facilities show only when the user's role on the **active team** is
  something other than player or parent. Someone who coaches one team and is a parent on
  another sees the rows change with the team switcher. League still also needs its plan feature.
- With no active team the three rows are hidden. League admins keep their League admin section.

    MY PROFILE
      My Profile        Recruiting page, measurables and stats  >
    TEAM
      Roster  >
      Practices  >
      Goals  >

### My Profile screen (`more/profile`)

    [photo]  Sam Rivera                    Pro · Included with Hawks
             SS · 2027 · Diamond Prep HS
    VISIBILITY   Public — anyone with the link       [Make private]
                 diamondos.app/p/sam-rivera          [Share]
    ABOUT        bio
    MEASURABLES  6'1" · 180 lb · 60-yd 6.9 · Exit 88 ...
    ACADEMICS    GPA · SAT · ACT · Target majors
    ACHIEVEMENTS
    HIGHLIGHTS   videos (tap to play)        Manage on the web
    PHOTOS       gallery                     Manage on the web
    CAREER STATS career totals, then by season

**Edit** in the header opens a form with the web form's fields: handle, headline, bio, height,
weight, GPA, SAT, ACT, majors, the four measurables, achievements. Empty sections read "Not added yet".

States:

- **No profile, Player Pro:** a short form to pick a handle and create it (private), as on the web.
- **No profile, no Player Pro:** "A recruiting profile comes with Player Pro, which your team's plan
  doesn't include." No price and no purchase link. The web hides the item here; the app shows it,
  because the request is that players see the section.
- **Profile, no Player Pro:** details stay editable; publishing says "Pro required", as on the web.
  A profile already public can still be made private.
- **Offline or failed:** the usual error with Try again. Online only, nothing stored in WatermelonDB.

### Server

- `lib/services/player-profile/` with load, create, update, set visibility and career stats, each
  authorized by the existing `canEditRecruitingProfile`. The web's create, update and publish
  actions become thin wrappers over it. What the web accepts today it still accepts.
- Routes: `GET | POST | PATCH /api/m/v1/players/:userId/profile`, `POST …/profile/visibility`,
  `GET …/career-stats` (separate because replaying a career is slow; the page shows without it).
- Input and response schemas in `@baseball/shared`. The career stats loading moves out of the web
  component into a function both use.
- The Pro read must fail as an error here: `getPlayerPro` turns a failed read into "not Pro, no
  profile", which would show the wrong screen.
- An edit sends the `updated_at` it opened; if a parent saved meanwhile it is refused with the
  usual stale-edit message. The web form keeps last-write-wins.

### Testing

Service and route tests (owner, linked parent, stranger refused, not Pro, taken handle, stale edit,
failed read); More tab tests for player, parent, coach, scorekeeper, no team and team switch;
screen tests for each state; a simulator look in Light, Dark and Dugout.

## Release

Deploy the web before shipping the app build. An app that meets an older web shows the error state.

## Left to the builder

Component split, exact copy and spacing, following existing mobile screens and themed classes.

# Organization home page layout — design

Date: 2026-12-20
Status: draft for review
Size: a small change (one column, one editor, one page split)

## Intent

Organization admins should have a base level of visual control over their
public home page (`/o/[slug]`): they decide where each section sits.
Announcements and sponsor ads stay manageable as they are today, on their own
admin page under Home page.

Today the order is fixed in code (Register banner, Announcements, Leagues,
Sponsors), and the announcements and sponsors editor is the bulk of a page
called "Home page", which is why it was hard to find.

## Decided with the product owner

- The Home page admin screen is where section placement is set.
- Announcements & sponsors is a sub-page under Home page.
- Placement is a **main column and a narrower side column**; each section goes
  in one of them and moves up or down within it.

## Approaches considered

1. **Main and side column (picked).** Real control over where things sit, and
   hard to break. Costs narrow versions of the sections.
2. Order only, one column. Least work, but nothing can sit side by side.
3. Order plus half or full width per section. Most flexible, but uneven
   heights leave gaps and a lone half looks unfinished.

## What the admin sees

```
Sidebar                        Home page
  Overview                       View public page ->
  Home page
    Announcements & sponsors     Page layout
  Registration                    Main column             Side column
  Public page                     Register banner  v  >   Our sponsors    <
  Leagues                           Shows while             3 showing
                                    registration is open
                                  Announcements   ^ v >
                                    Hidden
                                  Leagues         ^   >
                                  [Save layout] [Undo changes] [Reset to default]

                                 Announcements & sponsors ->
                                 Leagues on the home page  (as today)
```

- Every section has labelled Move up, Move down and Move to side / main column
  buttons (keyboard and touch friendly; no drag and drop).
- Each section shows a line saying whether visitors see it now, and why not:
  "Shows while registration is open", "Hidden", "Nothing to show right now",
  "Not included in your plan".
- Changes apply on **Save layout**, so visitors never see a half-arranged page.

## What visitors see

- The name and logo header always stays on top, full width.
- Wide screens (1024 px and up): main column plus a side column of about
  18 rem. Smaller screens: one column, main column sections first, then side.
- When one column has nothing to show (no current sponsors, say), the other
  takes the full width. No empty column is ever drawn.
- In the side column, sponsors and leagues are one across, and an
  announcement's photo sits above its text.
- With nothing in the side column, the page is exactly today's page. That is
  the default, so existing organizations see no change until they save. One
  exception: a league card's Teams line no longer slides under the card below
  it, a bug found while checking the side column.

## How it is built

- **Database:** migration `20261231000000` adds nullable
  `organizations.home_layout jsonb` (null = default; must be an object) and a
  guard trigger so only the service role changes it, because RLS lets
  organization admins update their own row. pgTAP tests cover both.
- **Shared (`@baseball/shared`):** the section ids (`register`,
  `announcements`, `leagues`, `sponsors`), the save schema (every section
  exactly once across the two columns), `organizationHomeLayout(raw)`, which
  reads a stored value safely (unknown or repeated ids dropped, missing ones
  added to the end of the main column, so a later new section can't vanish),
  the pure move functions and `visibleHomeColumns(layout, shown)`.
- **Service:** `saveOrganizationHomeLayout` in
  `lib/services/organizations/organization-home.ts`. Same rule as hiding a
  league: an organization admin or platform admin, and not an automatic
  one-league organization (`conflict`).
- **Admin pages:** `/organization/[orgSlug]/home` holds the layout editor, a
  link to the sub-page and the existing leagues card;
  `/organization/[orgSlug]/home/announcements` holds the existing
  `OrganizationPromotionsManager` unchanged. The platform admin organization
  Home tab is split the same way (`…/home`, `…/home/announcements`).
- **Sidebar:** link items gain an optional `nested` flag, drawn indented. The
  organization Overview header also links Announcements & sponsors.
- **Public page:** `/o/[slug]` renders sections from the layout.
  `Announcements`, `Sponsors` and `LeagueButtons` take an optional `narrow`
  prop; without it their output is unchanged, so league pages don't change.
- **Copy:** the organization intros that name a fixed position ("at the top of
  the organization page", "after the leagues") are reworded.
- **Docs:** CLAUDE.md (OrganizationHome, WorkspaceSelector, Database).

## Calls made here, open to correction

- Placement has no show/hide switch. Announcements and sponsors already have
  Hidden, each league has its own switch, and the Register banner always shows
  while registration is open, so families can't miss it.
- Arranging the page needs no paid plan; announcements and sponsors keep their
  existing plan rule.
- If two admins save layouts at once, the last save wins.

## Not included

- League home pages. Leagues can turn sections on and off, but not move them.
- Colors, banners, custom text sections, drag and drop, and a mobile screen
  (the organization home page is web only).

## Testing

Unit tests for the shared layout functions, service, sidebar menu, layout
editor and public page columns; pgTAP for the column and guard; and a look at
the rendered page in both layouts, at phone and desktop widths, in Light and
Dark. The migration goes to production before the web code merges.

# Organization Home Layout Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Organization admins arrange their public home page's sections in a main and a side column; Announcements & sponsors is a page under Home page.

**Architecture:** Nullable `organizations.home_layout jsonb` read through a tolerant pure parser in `@baseball/shared`. A service saves it; a client editor drafts it and saves once; `/o/[slug]` renders two columns from it.

**Spec:** `docs/superpowers/specs/2026-12-20-organization-home-layout-design.md`

## Global Constraints

- Default layout is today's order, all in main; default public markup is unchanged.
- League pages don't change: `narrow` is optional on shared components.
- Side column from 1024 px (`lg:`); below it, main sections first, then side.
- Writers: organization admins and platform admins, never on an automatic organization.
- Themed palette classes only; no raw hex.

## Review Focus

- Stored layout malformed or missing a section -> the page still shows every section (Task 1).
- Only the side column has content -> it takes the full width, not a 18rem strip (Task 1, 5).
- A signed-in admin writing the column directly through RLS -> refused (Task 2).
- Refresh while a draft is unsaved (a league switch saves) -> the draft survives (Task 4).
- A section moved to its column's edge -> its button is disabled and keyboard focus is not lost (Task 4).

### Task 1: Shared layout rules
Files: create `packages/shared/src/utils/organization-home-layout.ts` + test; schema in `validation/organization.ts`; export from `utils/index.ts`.
Produces: `ORGANIZATION_HOME_SECTIONS`, `OrganizationHomeSection`, `OrganizationHomeLayout {main, side}`, `DEFAULT_ORGANIZATION_HOME_LAYOUT`, `organizationHomeLayout(raw: unknown)`, `HomeSectionMove = 'up'|'down'|'main'|'side'`, `moveHomeSection(layout, section, move)`, `visibleHomeColumns(layout, shown: ReadonlySet<Section>)`, `saveOrganizationHomeLayoutInputSchema {organizationId, layout}` (each section exactly once).
- [ ] Failing tests, implement, pass, commit.

### Task 2: Migration `20261231000000_organization_home_layout.sql`
Column, object check, trigger `organizations_guard_home_layout_update` (HINT `home_layout_change_not_allowed`), generated types, pgTAP `organization-home-layout.test.sql`.
- [ ] Write test and migration, run if a local Postgres is available (else CI), commit.

### Task 3: Service `lib/services/organizations/organization-home-layout.ts`
Produces: `loadOrganizationHomeSettings(db, actor, {organizationId})` -> `{autoCreated, layout, leagues, notes: Record<Section, {shown, note}>}`; `saveOrganizationHomeLayout(db, actor, input)` -> `{layout}`; pure `homeSectionNotes(...)`.
- [ ] Failing tests (admin saves; platform admin saves; stranger not_found; automatic conflict; missing section invalid; write failure failed; each note), implement, pass, commit.

### Task 4: Admin pages, editor, sidebar
`HomeLayoutEditor.tsx` (draft, Save layout, Undo changes, Reset to default), `home/announcements/page.tsx` on both the organization and platform admin sides, `OrganizationHomeAdmin` split, `MenuItem.nested`, Overview header link, reworded organization copy.
- [ ] Failing tests for editor and menu, implement, pass, commit.

### Task 5: Public page
`HomeColumns` in `app/o/[slug]/_components/`, `narrow` on `Announcements`, `Sponsors`, `LeagueButtons`; `layout` in `OrganizationHomeData`.
- [ ] Failing tests, implement, pass, commit.

### Task 6: Docs and verification
CLAUDE.md; type-check, lint, all web and shared tests; render both layouts at phone and desktop widths in Light and Dark; review.

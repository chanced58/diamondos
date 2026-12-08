# Public Dark Mode Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every web page follows the visitor's theme preference (default System). Public pages get a floating theme button, and the scorer, print pages and `global-error` stay Light.

**Architecture:** The route check that forces Light is removed from `ThemeProvider` and the pre-paint bootstrap. The route list survives only as the signed-in app's route list (renamed). It drives the middleware sign-in redirect and where the floating toggle shows. Public pages are then cleaned of raw colors, and their logos, sponsor tiles and hero are made readable in Dark and Dugout.

**Tech Stack:** Next.js 14 App Router, React 18, Tailwind with theme-backed palette (`--dos-*` vars), Jest and @testing-library/react (jsdom).

**Spec:** `docs/superpowers/specs/2026-12-07-public-dark-mode-design.md`

All paths below are relative to `apps/web/src/` unless they start with `docs/` or are `CLAUDE.md`. Run tests with `pnpm --filter web test -- <pattern>` from the repo root. If the filter name differs, check `apps/web/package.json` `name`.

## Global Constraints

- **Light stays pixel-identical on every page.** `lib/theme/__tests__/palette-light-parity.test.ts` must pass unchanged, and no Light CSS value changes.
- **No `dark:` Tailwind variants.** Gray and hue classes are theme-backed.
- **No raw hex or unthemed hues** (slate, zinc, sky, teal, indigo, etc.) in scanned files. Each `RAW_COLOR_ALLOWLIST` entry needs a concrete reason.
- **Light islands stay Light:**
  - `ScorerLightScope` and `score/error.tsx`
  - the print pages
  - `global-error.tsx` (its own `<html data-theme="light">`)
- **Storage-failure fallback.** If `localStorage` throws, the preference is System. Only an exception in the resolution itself gives `light`.
- **Theme preference.** Stored per device under `dos_theme`. Values come from `THEME_PREFERENCES` (`system | light | dark | dugout`). Menu labels are exactly `System`, `Light`, `Dark`, `Dugout`.
- **Sign-in redirects unchanged.** Exactly the routes redirected today are still redirected.
- **One theme-color meta**, created only by the bootstrap (`theme-color-hydration.test.ts`).

## Review Focus

1. **Client-side navigation across the app/public boundary.** The toggle should appear on public pages and disappear in the app without a reload, and the theme should not change. Owned by Task 3 (pathname rerender test).
2. **Clicking outside the open menu or pressing Escape.** The menu should close. Escape should also return focus to the button. Owned by Task 3.
3. **Printing a public page.** The toggle and its spacer should not print (`print:hidden`). Owned by Task 3.
4. **`/players/signup` vs `/players/me` and `/leagues` vs `/league`.** The prefix match must stay on segment boundaries, or a public page gets a sign-in redirect. Owned by Task 1.
5. **A league with no banner in every color scheme under Dark and Dugout.** Hero text should stay readable. Owned by Task 5 (contrast test over every scheme).

---

### Task 1: Rename the route list to the app's route list

A pure rename. Behavior is unchanged: `ThemeProvider` and the bootstrap still force Light off app paths until Task 2.

**Files:**
- Create: `lib/app-paths.ts` (moved from `lib/theme/themed-paths.ts`, then delete the old file)
- Move test: `lib/theme/__tests__/themed-paths.test.ts` → `lib/__tests__/app-paths.test.ts`
- Modify: `middleware.ts:3,54-56`, `components/providers/ThemeProvider.tsx:24,148`, `lib/theme/bootstrap-script.ts:2,22`

**Interfaces:**
- Produces: `APP_PATH_PREFIXES: readonly string[]` (same entries as today's `THEMED_PATH_PREFIXES`) and `isAppPath(pathname: string): boolean` (same segment-boundary match).

- [ ] **Step 1: Move and rename the test**
  - The `it.each` "keeps %s light" list becomes "%s is not an app path". Same paths: `/`, `/l/x`, `/leagues`, `/login`, `/players/signup`, `/p/abc`, `/about`, `/demo`, `/offline`, `/auth/callback`.
  - "themes %s" becomes "%s is an app path".
  - Keep the segment-boundary, never-bare-`/players` and disk-walk cases, renamed. The public-folder walk asserts `isAppPath` is false.
  - Imports come from `../app-paths`.
- [ ] **Step 2: Run it.** `pnpm --filter web test -- app-paths`. Expected: FAIL, module not found.
- [ ] **Step 3: Create `lib/app-paths.ts`** with the renamed exports. Rewrite the doc comment: "The signed-in app's routes: the middleware redirects signed-out visitors away from them, and the floating theme toggle is hidden on them. A disk-walk test keeps this list in sync with `src/app/(app)`." Delete `lib/theme/themed-paths.ts` and update the three importers. Update the `middleware.ts` comment to "sharing the app route list keeps this from drifting".
- [ ] **Step 4: Run the tests.** `pnpm --filter web test -- app-paths middleware theme-provider bootstrap-script`. Expected: all PASS.
- [ ] **Step 5: Run the type check.** `pnpm --filter web type-check`. Expected: no errors.
- [ ] **Step 6: Commit.** `refactor(web): rename themed paths to the app route list`

---

### Task 2: Theme every route

**Files:**
- Modify: `components/providers/ThemeProvider.tsx:148-150`, `lib/theme/bootstrap-script.ts`
- Test: `components/providers/__tests__/theme-provider.test.tsx`, `lib/theme/__tests__/bootstrap-script.test.ts`, `lib/theme/__tests__/theme-color.test.ts`/`theme-color-hydration.test.ts` if they assert Light on a public path

**Interfaces:**
- Consumes: nothing from Task 1. After this task neither file imports `app-paths`.
- Produces: `appliedTheme` from `useAppearance()` is now `resolveTheme(preference, systemDark)` on every route.

- [ ] **Step 1: Update the provider tests**
  - Rewrite "re-applies on pathname change: dark app page to light public page" as "keeps the preference across app and public pages". With `dos_theme=dark` on `/dashboard`, then `/l/x`, then `/dashboard`, `htmlTheme()` is `'dark'` each time.
  - Add "resolves System from the OS on a public page": pathname `/l/x`, nothing stored, OS dark gives `'dark'`.
  - In the theme-color block, rewrite "dark OS, public page stays navy" so a public page with a dark OS gets the Dark theme color.
- [ ] **Step 2: Update the bootstrap tests**
  - Replace "forces light on a public path regardless of preference" with "applies a stored dark preference on a public path" (`pathname: '/l/x'`, `stored: { dos_theme: 'dark' }` gives `'data-theme': 'dark'`).
  - Add "resolves System from the OS on a public path" (`/p/abc`, `systemDark: true` gives `dark`).
  - Keep "falls back to System when localStorage.getItem throws" unchanged.
  - Update the theme-color "public path stays navy" case to expect the Dark color.
- [ ] **Step 3: Run them.** `pnpm --filter web test -- theme-provider bootstrap-script theme-color`. Expected: the new cases FAIL.
- [ ] **Step 4: Implement**
  - In `ThemeProvider`, `appliedTheme = resolveTheme(prefs.themePreference, systemDark)`. Drop the `usePathname` call if nothing else needs it; keep it if the existing rerender tests depend on re-render.
  - In the bootstrap, delete the `prefixes` variable and loop. Always resolve `pick('dos_theme',prefs,'system')` and keep the outer `catch → 'light'`.
  - Update both doc comments, removing "on signed-in app paths".
  - Update `app/layout.tsx`'s comment beside `data-theme="light"` to say it is the no-JS default that the bootstrap overrides.
- [ ] **Step 5: Run the tests again.** Same command. Expected: PASS.
- [ ] **Step 6: Run the parity test.** `pnpm --filter web test -- palette-light-parity theme-color-hydration`. Expected: PASS.
- [ ] **Step 7: Commit.** `feat(web): follow the theme preference on public pages`

---

### Task 3: Floating theme button

**Files:**
- Modify: `components/ui/icons.tsx` (add `sun` and `moon` to `Icon`, same stroke style, 24px viewBox)
- Create: `components/theme/PublicThemeToggle.tsx`
- Test: `components/theme/__tests__/PublicThemeToggle.test.tsx`
- Modify: `app/layout.tsx` (render `<PublicThemeToggle />` after `{children}` inside `<ThemeProvider>`)

**Interfaces:**
- Consumes:
  - `isAppPath` (Task 1)
  - `useAppearance()` → `{ themePreference, appliedTheme, setThemePreference }`
  - `THEME_PREFERENCES` from `@baseball/shared`
  - `Icon.sun`, `Icon.moon`, `Icon.ball`
- Produces: `export function PublicThemeToggle(): JSX.Element | null`

**Behavior the tests pin:**
- **App paths.** On an `isAppPath(pathname)` route it renders nothing.
- **Elsewhere it renders two things:**
  - an in-flow spacer `<div aria-hidden className="h-20 print:hidden" data-testid="theme-toggle-spacer" />`, rendered on the server too. This is the clearance mechanism: the end of every public page can scroll clear of the button.
  - after mount (a `useEffect` flag), a fixed button, `fixed z-40 print:hidden`. Its position is `bottom: calc(16px + env(safe-area-inset-bottom))` and `right: calc(16px + env(safe-area-inset-right))`.
- **The button.**
  - It is `h-11 w-11` (44px), rounded-full, with `bg-app-surface border border-app-border shadow` and `text-app-fg`.
  - It carries `aria-label="Theme"`, `aria-haspopup="menu"` and `aria-expanded`.
  - The icon reflects `appliedTheme`: light → `sun`, dark → `moon`, dugout → `ball`.
- **The menu.**
  - It opens above the button, `role="menu"`, with four `role="menuitemradio"` items in `THEME_PREFERENCES` order. Labels are `System`, `Light`, `Dark`, `Dugout`, and `aria-checked` is set on the current `themePreference`.
  - Choosing an item calls `setThemePreference(value)` and closes the menu.
  - Arrow Up/Down move focus, Enter/Space choose, and Escape closes and returns focus to the button. A `mousedown` outside closes it.
  - Under `data-motion="off"` it uses no transition: use only Tailwind `motion-safe:` transitions or none.

- [ ] **Step 1: Write the failing tests**
  - Use a real `ThemeProvider`, and mock `next/navigation` `usePathname` and `matchMedia` as `theme-provider.test.tsx` does.
  - Test names:
    - `renders nothing on an app path` (`/dashboard`: no button, no spacer)
    - `renders the button and spacer on a public path` (`/l/x`)
    - `hides when navigating into the app and shows again on the way out` (rerender `/l/x` → `/dashboard` → `/p/abc`)
    - `lists System, Light, Dark, Dugout with the current one checked`
    - `choosing Dark sets the preference and re-themes the page` (`localStorage.dos_theme === 'dark'` and `<html data-theme="dark">`, menu closed)
    - `Escape closes the menu and focuses the button`
    - `clicking outside closes the menu`
    - `button and spacer are hidden when printing` (both carry `print:hidden`)
- [ ] **Step 2: Run them.** `pnpm --filter web test -- PublicThemeToggle`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** `sun` and `moon` in `Icon` and `PublicThemeToggle`, and render it in `app/layout.tsx`.
- [ ] **Step 4: Run the tests again.** `pnpm --filter web test -- PublicThemeToggle no-raw-colors`. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(web): floating theme button on public pages`

---

### Task 4: Raw-color cleanup and scan every page

**Files:**
- Modify: `__tests__/no-raw-colors.test.ts`
- Create: `components/league-home/SignedInOnlyNotice.tsx`, or next to the league pages in `app/l/[slug]/_components/`
- Modify:
  - `app/l/[slug]/page.tsx:70-76`
  - `app/l/[slug]/team/[teamId]/page.tsx:52-58`
  - `app/l/[slug]/stats/page.tsx:58-64`
  - `app/l/[slug]/history/page.tsx:48-54`
  - `app/about/page.tsx:127`
  - `app/demo/player-profile/sections/CharacterCard.tsx:11`

**Interfaces:**
- Produces: `SignedInOnlyNotice({ loginHref }: { loginHref: string }): JSX.Element`. It renders the existing "This league is visible to signed-in users only." copy and sign-in link with `text-app-fg-muted` and a themed button (`bg-gray-900 text-white`, which is theme-backed, or the app's primary button classes). Each page passes the same `href` it uses today.

- [ ] **Step 1: Widen the scan**
  - Set `SCAN_ROOTS = ['components', 'app']`.
  - `EXCLUDED_DIRS` keeps the scorer and adds `'app/api/'`. Remove `'components/home/'`.
  - Skip files named `opengraph-image.tsx` with a comment: generated images, not themed pages.
  - Add allowlist entries with these reasons:
    - `'app/l/[slug]/_components/LeaderBoard.tsx'`: "Podium gold/silver/bronze medal gradients with white text; medal colors are the same in every theme."
    - `'app/page.tsx'`: "Sample primary/secondary/accent colors for the demo branding object; user-chosen color data, not UI styling."
    - `'app/global-error.tsx'`, only if it has raw colors: "Renders its own Light document after the provider tree is gone."
  - Update the header comment to say every page is scanned.
- [ ] **Step 2: Run it.** `pnpm --filter web test -- no-raw-colors`. Expected: FAIL, listing the `/l` signed-in-only blocks, `about`, `CharacterCard` and anything else newly scanned.
- [ ] **Step 3: Fix each offender**
  - Use `SignedInOnlyNotice` in the four league pages.
  - In `about`, replace `var(--brand-600, #1d4ed8)` with `var(--brand-600)`, or the themed `rgb(var(--dos-…))` equivalent.
  - In `CharacterCard`, replace `sky-*` with the themed `brand-*` equivalents (`bg-brand-50 text-brand-700 border-brand-200`).
  - Fix any other offender the same way. Allowlist only with a concrete reason.
- [ ] **Step 4: Run the tests again.** `pnpm --filter web test -- no-raw-colors palette-light-parity`. Expected: PASS.
- [ ] **Step 5: Commit.** `fix(web): theme the public pages' raw colors and scan every page`

---

### Task 5: Hero contrast, logo chips, sponsor tiles and landing page

**Files:**
- Modify: `app/globals.css` (league-scheme block around lines 217-245, plus a `.logo-chip` rule)
- Modify: `app/l/[slug]/_components/Hero.tsx`, `app/l/[slug]/team/[teamId]/_components/TeamHero.tsx`, `app/leagues/_components/LeagueDirectory.tsx`, and any other public `<NextImage>`/`<img>` of an uploaded league or team logo (grep `logoUrl` under `app/l`, `app/leagues`, `app/p`)
- Modify: `app/l/[slug]/_components/Sponsors.tsx` (`SponsorTile`), and the sponsor slide if it renders its own image tile
- Modify: `app/page.tsx` (sticky header background, `var(--turf-700)` eyebrows), and wrap `<ScoringDemo>` in a Light island
- Test: `lib/theme/__tests__/globals-css.test.ts`

**Decisions:**
- **Hero background.** Add `--league-hero-bg` per scheme.
  - In Light it is unset, and the hero uses `var(--league-hero-bg, var(--app-brand))`, so Light is unchanged.
  - Under `[data-theme="dark"]` and `[data-theme="dugout"]`, each `.league-scheme-<key>` sets `--league-hero-bg` to that scheme's Light brand value: sandlot `var(--turf-700)`, royal-blue `var(--brand-700)`, crimson `#b91c1c`, royal-purple `#6d28d9`, sunset-orange `#c2410c`, teal `#0e7490`.
  - `Hero.tsx` gets class `league-hero`, and its inline no-banner background becomes `var(--league-hero-bg, var(--app-brand))`.
- **Logo chip.** Add `.logo-chip` to `globals.css`. It has no Light rule. `[data-theme="dark"] .logo-chip, [data-theme="dugout"] .logo-chip { background-color: #fff; }`, with padding only if needed so a round or square logo isn't clipped. Add the class to the logo element (or a wrapper) in each logo site. Hero's `bg-white/20` stays for Light, and `.logo-chip` overrides it in Dark and Dugout.
- **Sponsor tile.** The tile's white panel (`bg-white` … `border-gray-200`) gets `data-theme="light"` so it is a white Light island in every theme. The sponsor name below it stays themed.
- **Landing page.**
  - The sticky header's `rgba(255,255,255,.85)` becomes `rgb(var(--dos-app-bg) / 0.85)`. Check the token name in `globals.css`; use whichever `--dos-app-*` var backs `--app-bg`.
  - The `var(--turf-700)` text becomes the themed `text-turf-700` class, or `rgb(var(--dos-…-turf-700))`.
  - The `var(--brand-900)` band with white text stays as it is: an always-dark band reads in every theme. Confirm in Task 7.
  - Wrap `<ScoringDemo …/>` in `<div data-theme="light" className="bg-app-bg text-app-fg rounded-…">`, matching the current wrapper's shape.

- [ ] **Step 1: Write the failing CSS tests** in `globals-css.test.ts`
  - Next to the pinned "white text on the scheme brand fails 4.5:1" case, add `white hero text meets 4.5:1 on the Dark/Dugout hero background for every scheme`. Parse `--league-hero-bg` per scheme for both themes, resolving `var(--turf-700)`/`var(--brand-700)` from the file as the existing helpers do, and assert `contrastRatio('#ffffff', bg) >= 4.5`.
  - Add `logo-chip is white in Dark and Dugout and has no Light rule`.
- [ ] **Step 2: Run them.** `pnpm --filter web test -- globals-css`. Expected: FAIL.
- [ ] **Step 3: Implement** the CSS and component changes above.
- [ ] **Step 4: Run the tests again.** `pnpm --filter web test -- globals-css palette-light-parity no-raw-colors`. Expected: PASS.
- [ ] **Step 5: Commit.** `fix(web): readable league hero, logos and sponsor tiles in Dark and Dugout`

---

### Task 6: Docs

**Files:** `CLAUDE.md` (Theming section, the **ThemePreference** glossary entry, and every reference to `THEMED_PATH_PREFIXES` / `themed-paths.ts`), `docs/superpowers/specs/2026-11-02-dark-mode-design.md`

- [ ] **Step 1: Edit `CLAUDE.md`**
  - Replace "public routes always get `light`" with: every route follows the preference (default System, anonymous visitors too).
  - Light islands are the scorer, print pages and `global-error`, plus sponsor tiles, the landing scoring demo, and logos in Dark and Dugout via `.logo-chip`.
  - Public pages show `PublicThemeToggle`.
  - Replace the `THEMED_PATH_PREFIXES` bullet with: "A new top-level `(app)` route must be added to `APP_PATH_PREFIXES` (`apps/web/src/lib/app-paths.ts`): the middleware redirects signed-out visitors from it and the theme toggle is hidden on it; the disk-walk test fails otherwise."
  - The `no-raw-colors` test now scans all of `app/` and `components/`.
  - In the **ThemePreference** glossary entry, replace "On the web it applies only on signed-in `(app)` routes … always render Light" with the new rule.
- [ ] **Step 2: Add a supersede note** at the top of `2026-11-02-dark-mode-design.md`: "The 'public pages stay light' non-goal is superseded by `2026-12-07-public-dark-mode-design.md`."
- [ ] **Step 3: Check for stale references.** `grep -rn "THEMED_PATH\|themed-paths\|isThemedPath" CLAUDE.md apps/web/src docs/superpowers/specs`. Expected: matches only in the 2026-11-02 spec's historical text.
- [ ] **Step 4: Commit.** `docs: dark mode on public pages`

---

### Task 7: Verify in the browser and review

- [ ] **Step 1: Run the full checks.** `pnpm --filter web test && pnpm --filter web type-check && pnpm --filter web lint`. Expected: all pass.
- [ ] **Step 2: Diff the Light CSS.**
  - Run `pnpm --filter web build` on this branch and on `main`.
  - Extract every rule that applies under Light (everything except `[data-theme="dark"]` / `[data-theme="dugout"]` selectors) from the built CSS and diff.
  - Expected: only new `.logo-chip`/`--league-hero-bg` rules scoped to Dark and Dugout, and the toggle's utility classes. No changed Light values.
- [ ] **Step 3: Walk through every public page**
  - Run `pnpm dev:web`, then visit each page in Light, Dark and Dugout, at desktop and at 375px width:
    - `/`
    - `/about`
    - `/demo/*`
    - `/leagues`
    - a `/l/[slug]` page with and without a banner, and its stats, team, player and history pages
    - a `/p/[handle]` profile
    - `/login`
    - `/players/signup`
    - `/offline`
    - a 404
  - Check for:
    - no flash on hard reload
    - System following an OS flip
    - the toggle never blocking the last content after scrolling
    - sponsor logos on white
    - the hero readable
  - Then toggle Dark on `/l/[slug]`, open `/dashboard`, and confirm it is Dark. Change it in Settings → Appearance, go back, and confirm the change.
  - Confirm the scorer, a print page and `global-error` stay Light with Dark set.
  - Local sign-in is blocked in worktrees (see memory). Check the app-side pages with whatever session works, or by script, and say so in the report.
- [ ] **Step 4: Run CodeRabbit.** `~/.local/bin/coderabbit review --agent --committed --base main -c CLAUDE.md`. Fix real findings and commit each fix.

# Dark mode on public web pages — design

Date: 2026-12-07
Status: draft, awaiting approval
Builds on: `2026-11-02-dark-mode-design.md` (dark mode for the signed-in app)

## Intent

The site should be able to render every web page in dark mode, mainly the public pages: the league home and its team, player, stats and history pages, `/p/[handle]` profiles, `/leagues`, sign-in and the rest. Today those pages are always Light. That was a deliberate non-goal of the first dark-mode design, which treated "a public league page turning dark because a signed-in visitor has Dark set" as an anti-goal. This design reverses that decision on purpose.

Any visitor, signed in or not, gets a toggle on public pages to choose the theme. A visitor who hasn't chosen gets their device's setting.

## Goals

- Every web page follows the visitor's theme preference, except the Light islands listed under Constraints.
- One preference per device, shared by public pages and the signed-in app. A choice made on a league page carries into the app, and a choice made in the app's Settings → Appearance carries out to the public pages.
- Default is **System**: with nothing saved, a page follows the device's light/dark setting. This applies to anonymous visitors on public pages too.
- A small floating theme button appears on every page outside the signed-in app. It offers System, Light, Dark and Dugout.
- Public pages look right in Dark and Dugout: readable text, visible borders, league color schemes with enough contrast, sponsor logos still visible.
- No flash of the wrong theme on load, on any page.

## Non-goals

- Mobile app. Its `(auth)` screens and the scorer stay as they are.
- Saving the preference to the database or syncing it across devices. It stays per device under `dos_theme`, as today.
- A league-level setting that forces a public league page Light or Dark. League admins can't override the visitor.
- Restyling public pages beyond what they need to work in Dark and Dugout.
- Open Graph images (`opengraph-image.tsx`) and emails. They're generated images or messages, not themed pages.

## Anti-goals

These count as failures even if everything else works:

- **Light changes.** Light must stay pixel-identical on every page, public pages included. The `palette-light-parity` test and a Light diff of the built CSS guard this.
- **Wrong-theme flash.** A public page that flashes white before going dark, or dark before going white.
- **Broken sign-in redirects.** Making pages themed must not change which routes require sign-in (see "Separate theming from the sign-in check").
- **A toggle that blocks content.** The floating button may pass over content while the page scrolls (that is the accepted cost of a floating button). But everything a visitor needs to tap must be reachable by scrolling it clear of the button: the last row of a table, footer links, the sponsor and announcement controls. *(Builder-check clarification, my call.)*
- **Unreadable logos.** A dark logo on a sponsor ad or a league banner that disappears in Dark.

## Constraints

- **Light islands stay Light**, whatever the page theme:
  - the scorer (`ScorerLightScope`, `score/error.tsx`)
  - print pages (`opponents/.../card/print`, `PrintCoachCard`), plus printing, which already forces Light through `beforeprint` and `@media print`
  - `global-error.tsx`, which renders its own `<html data-theme="light">` because the provider tree is gone when it renders
- **Sponsor ad photos sit on white.** On the web this means a white panel inside a Light island, matching how the mobile app shows them, so dark logos stay visible.
- **Theme-backed classes, no raw colors.** Follow the existing conventions in CLAUDE.md → Theming. Gray and hue classes are theme-backed, so pages don't add `dark:` variants or raw hex. Every `RAW_COLOR_ALLOWLIST` entry needs a concrete reason.
- **One pre-paint script.** `buildAppearanceBootstrapScript` stays the only pre-paint script, and `ThemeProvider` stays its mirror.
- **One theme-color meta.** The single-meta rule for `<meta name="theme-color">` stays as it is (`theme-color-hydration.test.ts`).

## Approaches considered (placement of the public toggle)

1. **Floating button on every non-app page — chosen.** The root layout renders it once, so every public page is covered, including sign-in, error and not-found pages and any page added later. The cost is that it floats over content, so it's kept small and placed clear of interactive content.
2. **A toggle in each page's own footer or header.** It blends into each page better. But most public pages have no shared header or footer, so one would have to be added per page, and new pages could easily miss it.
3. **A new shared public header via a `(public)` route group.** This means moving every public folder into one group, a large file move touching routes and the disk-walk tests for a small feature. Rejected.

The question of default behavior was decided too. Before a visitor touches the toggle, public pages follow the **device setting**. The alternative was Light until chosen, which was rejected.

## Design

### 1. Theme every route

`ThemeProvider` and the bootstrap script stop forcing Light by route. Every page resolves the theme as `resolveTheme(preference, systemDark)`, and the Light islands above handle the exceptions.

- **`ThemeProvider`.** `appliedTheme` becomes `resolveTheme(prefs.themePreference, systemDark)` with no path check.
- **Bootstrap script.** It drops the prefix loop and always resolves from `dos_theme` and `prefers-color-scheme`. Error handling is unchanged. If `localStorage` throws, the preference falls back to **System**, as `pick()` and `ThemeProvider.safeRead` already do. Only an exception in the resolution itself falls back to `light`. Its tests are updated to match.
- **`app/layout.tsx`.** It keeps `data-theme="light"` as the server-rendered default that the bootstrap script overrides before paint. Non-JS visitors get Light.

### 2. Separate theming from the sign-in check

`isThemedPath` / `THEMED_PATH_PREFIXES` also drive the unauthenticated redirect in `middleware.ts`. The list stays, but it is renamed to what it now means: the signed-in app's routes.

- `THEMED_PATH_PREFIXES` becomes `APP_PATH_PREFIXES`, and `isThemedPath` becomes `isAppPath`. The new file is `lib/theme/themed-paths.ts` → `lib/app-paths.ts`. The exact names and location are the builder's call.
- Its two remaining uses are:
  - the middleware sign-in redirect, unchanged in behavior
  - deciding where the floating toggle shows (section 3)
- The disk-walk test stays: every top-level `(app)` folder must be listed. The "public folder must not be themed" half of the test is reworded to "public folder must not be an app path", which is still true and still catches a public route accidentally put behind sign-in.
- Update the comments in `middleware.ts` and the bootstrap script.

### 3. Floating theme button

A client component, `PublicThemeToggle` (in `components/theme/` or similar; location is the builder's call), rendered once in `app/layout.tsx` inside `ThemeProvider`.

- **Where it shows.** On every path where `isAppPath(pathname)` is false. It's hidden in the signed-in app, which already has Settings → Appearance. It's also hidden when printing (`print:hidden`).
- **Look.** A round icon button about 40px wide, fixed bottom-right. It sits `16px` from the edges plus `env(safe-area-inset-*)`. It uses themed surface tokens (`bg-app-surface`, border, shadow) so it reads in every theme. The icon reflects the applied theme: sun (Light), moon (Dark), and for Dugout the icon the app's Appearance page already uses, if it has one. With System selected, the icon shows the resolved theme. Icons come from the icon library the web app already uses.
- **Menu.** Tapping the button opens a small popover menu above it listing System, Light, Dark and Dugout, with the current choice checked. Choosing one calls `setThemePreference` from `useAppearance()`, which writes `dos_theme` and re-themes immediately. Labels match the app's Appearance page. A choice of "System" is saved explicitly, same as the app does today.
- **Accessibility.**
  - The button has `aria-label="Theme"`, `aria-haspopup="menu"` and `aria-expanded`.
  - The menu uses `role="menu"` with `menuitemradio` items.
  - Arrow keys move between items, Enter and Space choose, and Escape or a click outside closes the menu and returns focus to the button.
  - The button meets the 44px touch target, using padding if the visual is 40px.
  - It honors `data-motion="off"` (no transition).
- **Clearance.** Public pages get enough bottom padding that the button never covers their last line or footer links. One way is a `pb-20` / safe-area padding on the public page containers, or a body class applied when the toggle shows; the mechanism is the builder's call. Check specifically:
  - `/l/[slug]`: footer links and the sponsor and announcement slideshows
  - `/l/[slug]/stats`, `/team`, `/player`: sortable tables at narrow widths
  - `/login` on a phone
  - `/p/[handle]`
- **Hydration.** It renders nothing until the provider has hydrated, so the server HTML has no button with a guessed icon.

### 4. Make public pages correct in Dark and Dugout

Scope: every page outside `(app)` — `app/page.tsx`, `about`, `demo/**`, `l/**`, `leagues/**`, `offline`, `p/**`, `(auth)/**`, `auth/**` (route handlers only, no UI), `error.tsx` and `not-found.tsx`.

- **Raw colors (about 20 found).** Replace with themed classes or `var(--app-*)`:
  - the "visible to signed-in users only" blocks in `l/[slug]/page.tsx`, `team`, `stats` and `history` (`text-slate-600`, `bg-slate-900 text-white`), ideally extracted into one shared component while there
  - `about/page.tsx` (`#1d4ed8` fallback)
  - `demo/player-profile/sections/CharacterCard.tsx` (`sky-*`)
- **Allowlist with reasons.**
  - `LeaderBoard` podium gold/silver/bronze gradients with white text: medal colors, the same in every theme.
  - `app/page.tsx` sample `primary_color` / `secondary_color` / `accent_color`: demo branding data standing in for user-chosen colors.
  - Any `/p/[handle]` player-chosen colors, if present: user-chosen colors.
- **League color schemes.** `.league-scheme-*` already has Dark/Dugout overrides in `globals.css` (with a contrast test pinning a known white-on-brand gap). Check the hero, standings highlight and leader cards on a real league page in each scheme in Dark and Dugout. Fix contrast gaps found, without touching the Light values.
- **Hero.** A league banner image is shown as-is. Any text laid over it must stay readable in Dark. If the hero relies on a light overlay, give it a theme-aware one. The hero **without** a banner puts white text on `--app-brand`. A `globals.css` comment notes that this fails contrast in Dark for every league scheme, so it must be fixed here (for example a darker hero-only brand shade in Dark and Dugout, or dark text), without changing Light.
- **Sponsor ads.** Wrap each ad photo tile in a Light island (`data-theme="light"`, white panel), as mobile does. Announcement photos are left as they are.
- **Logos.** League and team logos are uploaded by each league, so one manual check can't prove them readable. In Dark and Dugout, **always** show them on a white chip inside a Light island: `Hero.tsx` (whose `bg-white/20` backing would otherwise go dark), `team/[teamId]/_components/TeamHero.tsx`, `leagues/_components/LeagueDirectory.tsx`, and any other public place that shows an uploaded logo. In Light the chip must leave the logo looking exactly as today. *(My call.)*
- **Landing page (`app/page.tsx` and `components/home/`).**
  - The sticky header's `rgba(255,255,255,.85)` and the fixed `var(--turf-700)` / `var(--brand-900)` colors are not caught by the raw-color scan; make them theme-aware.
  - Remove the "always Light" exclusion of `components/home/` from the raw-color test.
  - The landing page's mini scoring demo (`ScoringDemo`) becomes a Light island, like the real scorer. *(My call.)*
- **Leaflet or other embedded third-party widgets on public pages, if any.** Leave their internals alone; only make sure the frame around them is themed.

### 5. Tests

- **`no-raw-colors.test.ts`.** Extend `SCAN_ROOTS` to cover all of `app/` except `app/api` and `opengraph-image.tsx` files, keeping the existing exclusions (scorer). New allowlist entries carry reasons.
- **`themed-paths.test.ts`.** Rename and rework it for `isAppPath`, as described in section 2. Drop the "keeps %s light" cases. Replace them with cases asserting those paths are not app paths.
- **Bootstrap script tests.** Assert the theme resolves from the preference on a public path (for example `/l/x` with `dos_theme=dark` → `dark`; no stored value plus a dark OS → `dark`). Keep the existing "falls back to System when localStorage.getItem throws" case.
- **ThemeProvider.** A public pathname resolves the preference, not Light.
- **`PublicThemeToggle`.**
  - Hidden on an app path, shown on a public path.
  - Lists the four choices with the current one checked.
  - Choosing one calls `setThemePreference`.
  - Escape closes the menu and returns focus.
- **Middleware test.** Unchanged behavior: an unauthenticated user on an app path is redirected, and on a public path is not.
- **`palette-light-parity`.** Must still pass unchanged.

### 6. Docs

Update CLAUDE.md → Theming:
- public routes now follow the preference
- the Light islands list
- the floating toggle
- the renamed `APP_PATH_PREFIXES` rule: a new top-level `(app)` route must still be added to it, now because of the sign-in redirect and the toggle, and it no longer controls theming
- the **ThemePreference** glossary entry: it no longer applies only on `(app)` routes, and anonymous visitors get it too

Add a note at the top of `2026-11-02-dark-mode-design.md` that its public-pages non-goal is superseded by this design.

## Verification before merge

- Every public route visited in Light, Dark and Dugout (desktop and phone width), with System following a flipped OS setting:
  - `/`
  - `/about`
  - `/demo/*`
  - `/leagues`
  - `/l/[slug]` and its stats, team, player and history pages
  - `/p/[handle]`
  - `/login`
  - `/players/signup`
  - `/offline`
  - a 404
- No flash on hard reload in each theme.
- Toggling on a public page and then opening `/dashboard` shows the same theme, and the other way round.
- The scorer, print pages and `global-error` stay Light with Dark set.
- A Light diff of the built CSS shows no Light change.

## Left to the builder

- File names and locations for the renamed path helper and the toggle component.
- The clearance mechanism for the floating button.
- Exact icons, provided they come from the existing icon library.
- Whether to extract the "signed-in users only" block into a shared component.
- Contrast fixes found during the league-scheme check, within the "Light stays identical" rule.

# Mobile About page

Status: approved 2026-12-27.

**Why:** when something goes wrong, a user should be able to tell support exactly what they are running and whether their plays have synced. Nothing in the app shows this.

**What**

- More → App → **About** (`more/about`), for every signed-in user: version and build number, the over-the-air update running (or "Original build"), phone, device ID; signed-in email, active team and role; last sync, plays waiting to send, and the sync problem when there is one.
- **Email support** opens a message to support@diamondos.app with the details filled in. With no mail app, an alert gives the address and points to Share.
- **Share details** opens the phone's share sheet (text, email, Copy) with the same plain text; times in it are exact (ISO), not relative.
- The sign-in form shows the version line, since someone who can't sign in can't reach More.
- Works offline; a value the phone can't give reads "Unknown".

**Approaches**

1. *A screen from what the app already has* (picked): JavaScript only, so it can ship over the air to 1.3.9 builds.
2. Clipboard and device-model libraries: native modules, so they need a new build; the share sheet already has Copy.
3. A report form posting to the server: needs server work, and fails offline, when it is needed most.

**Constraints:** no native change (`runtime:check` must still pass). `expo-constants` has no Android build number, so the build number is read from the `ExpoApplication` native module that `expo-notifications` already brings in, looked up optionally rather than added as a dependency (which would change the native fingerprint).

**Not included:** a report form, logs or screenshots, a web page, a server change.

**Steps:** 1. `about-details.ts` (pure rows and text) with tests. 2. `BUILD_NUMBER` and `versionLabel` in `lib/app-version.ts`. 3. The screen, its route and More row, with tests. 4. The sign-in version line, with a test. 5. CLAUDE.md.

# Expo SDK 57 + iOS scene life cycle Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move `apps/mobile` from Expo SDK 54 (old architecture) to SDK 57 (New Architecture) with `ios.enableSceneSupport`, so production iOS builds use Xcode 27.2 / the iOS 27 SDK and launch on iOS 27.

**Architecture:** One SDK per step: 55, then 56, then 57. Each step is `expo install expo@^N` plus `expo install --fix`, that SDK's breaking changes, the tests, and a `prebuild --clean` native build. SDK 55 is the risky step (the old architecture is removed, so WatermelonDB, Reanimated and NativeWind must work on the New Architecture), and it ends with a stop/go gate on WatermelonDB JSI. SDK 57 turns on scenes and moves the EAS image.

**Tech Stack:** Expo 57 / React Native 0.86 / React 19.2.3, expo-router 57, WatermelonDB 0.28, Reanimated 4 + react-native-worklets, NativeWind 4.2.7+, pnpm 9 monorepo, Jest (jest-expo), EAS Build.

**Spec:** `docs/superpowers/specs/2026-12-13-expo-sdk-57-scene-lifecycle-design.md`

## Global Constraints

- Expo SDK 57, `expo` ≥ 57.0.23, `expo-build-properties` ≥ 57.0.19; other Expo modules at `expo install --fix` versions.
- iOS `deploymentTarget` `"16.4"`; `ios.enableSceneSupport: true`; EAS `production.ios.image` = `macos-tahoe-26.6-xcode-27.2`. Never `latest`, `default`, `auto` or `sdk-*`.
- The WatermelonDB schema `version` stays **6** (`schema-version.test.ts`). The database name and adapter options stay unchanged.
- No `newArchEnabled` anywhere. No Reanimated 3 pin. No `expo.install.exclude` for Reanimated.
- One NativeWind runtime shared by `apps/mobile` and `packages/ui` (`single-nativewind-runtime.test.ts`).
- Single window: `UIApplicationSupportsMultipleScenes` false. `supportsTablet` stays true.
- `app.json` `version` `1.3.0`. `MIN_SUPPORTED_MOBILE_VERSION` is unchanged.
- Scene-breakage fixes (pnpm patch, JS workaround or our own config plugin) are allowed. Each gets a failing-first test, a "why / remove at SDK 58" comment, and a line in CLAUDE.md and in the PR. **Stop and ask the owner** before any fix touching the database, `game_events` or sync.
- Never delete a test to go green. Update tests that pin SDK 54 facts to the new facts.
- Native builds: `cd apps/mobile && NODE_PATH="$(cd ../.. && pwd)/node_modules/.pnpm/node_modules" node node_modules/expo/bin/cli prebuild --clean`. For pods: `(cd ios && env -u NODE_PATH LANG=en_US.UTF-8 pod install)`. For the iOS build: `xcodebuild` Release for the simulator, or `expo run:ios --configuration Release`. Use the simulator tool for screenshots.
- Conventional Commits, ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **A cold-start deep link under scenes** (magic-link `baseballcoaches://auth-callback`, a notification tap that launches the app) should open its screen, not land on Home or sign-in. *Pinned in Task 5 (device check, plus a fix with a test if it fails).*
2. **The theme picker under scenes:** choosing Dark or Light in More → Appearance should still drive keyboards, alerts and scroll indicators. `Appearance.setColorScheme` reaches windows through the application, and scenes change that. *Pinned in Task 5.*
3. **A second iPad window** must not open: two React instances on one WatermelonDB file would corrupt unsynced plays. *Pinned in Task 4 (config test) and Task 5 (iPad check).*
4. **The silent bridge fallback:** WatermelonDB quietly falling back to the bridge adapter (the warning "JSI SQLiteAdapter not available") should fail the gate, not pass unnoticed. *Pinned in Task 2.*
5. **Network on SDK 56's `expo/fetch` default:** a player document upload (multipart `FormData`), an `apiClient` timeout and Supabase Realtime should behave as on SDK 54. *Pinned in Task 3 (the `api-client` tests) and Task 5 (a device upload and live view).*

---

### Task 1: SDK 55 and the New Architecture (dependencies and config)

**Files:**
- Modify: `apps/mobile/package.json`, `packages/ui/package.json`, `apps/mobile/app.json`, `apps/mobile/babel.config.js`, `pnpm-lock.yaml`
- Create: `apps/mobile/src/__tests__/new-architecture.test.ts`
- Test: the existing `single-nativewind-runtime`, `router-runtime-version` and `node-engine` tests

**Interfaces:**
- Produces: the app on SDK 55 / React Native 0.83, with Reanimated 4 and `react-native-worklets` (versions from `expo install`) in both `apps/mobile` and `packages/ui`, and NativeWind ≥ 4.2.7.

- [ ] **Step 1: Write the failing test** `new-architecture.test.ts`:
  - `it('should not opt out of the New Architecture')`: `app.json` has no `newArchEnabled` key at any level; the `expo-build-properties` options have no `newArchEnabled`.
  - `it('should let expo install manage react-native-reanimated')`: `package.json` `expo.install?.exclude ?? []` does not contain `'react-native-reanimated'`.
  - `it('should use Reanimated 4 in the app and @baseball/ui')`: the major of `react-native-reanimated` in both package.json files is `4`.
- [ ] **Step 2:** Run `pnpm --filter mobile test -- new-architecture`. Expected: FAIL (exclude present, Reanimated 3).
- [ ] **Step 3:** `cd apps/mobile && npx expo install expo@^55.0.0 && npx expo install --fix`.
  - Remove the `expo.install` exclude.
  - Install the SDK 55 Reanimated and `react-native-worklets` in `apps/mobile` and `packages/ui` (devDependency there, same versions).
  - Raise nativewind to ≥ 4.2.7 in both.
  - In babel, replace `'react-native-reanimated/plugin'` with `'react-native-worklets/plugin'` if Reanimated 4 documents it (it must stay last).
  - Remove `newArchEnabled` from app.json.
  - Apply the SDK 55 app.json removals if present (`edgeToEdgeEnabled`, `notification`).
  - Keep `@expo/metro-runtime` at whatever version expo-router 55 declares.
- [ ] **Step 4:** Run `pnpm install && pnpm --filter mobile test && pnpm type-check`. Expected: all PASS, including `single-nativewind-runtime` and `router-runtime-version`. Fix SDK 55 API breaks the type-check finds (expo-router headless tabs `reset` → `resetOnFocus`, if used).
- [ ] **Step 5:** Commit `chore(mobile): upgrade to Expo SDK 55 on the New Architecture`.

### Task 2: WatermelonDB 0.28 on the New Architecture (stop/go gate)

**Files:**
- Modify: `apps/mobile/package.json` (`@nozbe/watermelondb` 0.28.0 and its matching `@nozbe/sqlite` and `@nozbe/simdjson`), `apps/mobile/app.json` plugins, `apps/mobile/src/db/index.ts`
- Delete (only if Step 4 shows they're unneeded): `plugins/with-watermelondb-android-jsi.js`, `src/db/android-jsi.ts`, `src/__tests__/watermelondb-android-jsi-plugin.test.ts`, `src/db/__tests__/android-jsi.test.ts`

**Interfaces:**
- Consumes: Task 1's SDK 55 app.
- Produces: `database` (`src/db/index.ts`) opened with `jsi: true` on both platforms, no fallback. No change to `schema`, `migrations` or `modelClasses`.

- [ ] **Step 1:** Upgrade WatermelonDB to 0.28.0 (with the sqlite and simdjson versions its package.json declares). Run `pnpm --filter mobile test`. Expected: PASS, with `schema-version.test.ts` still 6.
- [ ] **Step 2:** Build the iOS Release app for the simulator (`prebuild --clean`, pods, xcodebuild). Launch it on iOS 26.5 (scenes not on yet). Sign-in isn't possible locally (see memory `reference_local_e2e_setup`), so check the database through the app's logs.
  - Expected: no `JSI SQLiteAdapter not available` in the log, and the app reaches the sign-in screen.
  - Confirm JSI is in use with `global.nativeWatermelonCreateAdapter` defined: log it once in a throwaway dev build, and remove the log afterwards.
- [ ] **Step 3:** The same on the Android emulator (`expo run:android --variant release`). Test with the plugin removed first. If JSI isn't installed without it, restore it, adapted to 0.28's `WatermelonDBJSIPackage` (React Native 0.83 has no `JSIModulePackage`), and keep its tests updated.
- [ ] **Step 4: Gate.**
  - If either platform falls back to the bridge or fails to open the database, **stop and report to the owner**. Don't continue to Task 3.
  - Otherwise delete the Android JSI plugin, helper and tests if Step 3 showed 0.28 installs JSI on its own. Leave the `installAndroidWatermelonJsi` call out of `src/db/index.ts`, and drop the app.json plugin entry.
- [ ] **Step 5: Offline survival on SDK 55.**
  - Install the SDK 54 (main) release build on the Android emulator, create a game and record pitches offline (sign-in may need to be scripted; see memory `reference_local_e2e_setup`). Or, if sign-in is blocked, seed WatermelonDB rows through a debug build.
  - Install the SDK 55 build over it. Expected: the rows are still in the database.
- [ ] **Step 6:** Commit `chore(mobile): move WatermelonDB to 0.28 on the New Architecture`.

### Task 3: SDK 56 (iOS 16.4, expo-router without React Navigation)

**Files:**
- Modify: `apps/mobile/app.json` (`deploymentTarget` `"16.4"`), `apps/mobile/plugins/with-ios-pod-build-fixes.js` and its test (the minimum follows the app target), `src/navigation/open-in-tab.ts`, `src/navigation/navigation-theme.ts`, `src/navigation/NavigationThemeProvider.tsx`, their tests, `app/(tabs)/(home)/__tests__/index.test.tsx`, `apps/mobile/package.json`
- Test: `src/__tests__/ios-pod-build-fixes-plugin.test.ts`, `src/navigation/__tests__/*`, `src/lib/__tests__/api-client*.test.ts`

**Interfaces:**
- Produces: `openInTab` and `navigationThemeFor` with unchanged signatures, importing from expo-router (or wherever the codemod puts them).

- [ ] **Step 1: Update the tests first.**
  - `ios-pod-build-fixes-plugin.test.ts`: `'should raise every pod deployment target below the app minimum to 16.4'`, expecting `'16.4'` where it expected `'15.1'`.
  - Add `it('should target iOS 16.4')` to `new-architecture.test.ts`, or a new `ios-target.test.ts`, reading the expo-build-properties `ios.deploymentTarget` from app.json.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** `npx expo install expo@^56.0.0 && npx expo install --fix`.
  - Run the codemod `npx expo-codemod sdk-56-expo-router-react-navigation-replace apps/mobile/src apps/mobile/app`, then fix what it misses: the `jest.mock('@react-navigation/native')` in the Home test must mock the new module path.
  - Rename `Router` / `Route` types if they're used.
  - Set the deployment target to 16.4, and make the pod-fix plugin's minimum `'16.4'`.
  - Sweep the other SDK 56 breaks:
    - expo-status-bar removed props;
    - expo-file-system `copy` / `move` async; `game-export.ts` keeps `expo-file-system/legacy` if it still exists;
    - `@expo/vector-icons` stays a direct dependency.
- [ ] **Step 4:** Run `pnpm --filter mobile test && pnpm type-check && pnpm lint`. Expected: PASS. The `api-client` tests must pass under `expo/fetch`. If a test exposes a `FormData` or timeout difference, fix `api-client.ts` and keep the test. Only if Supabase misbehaves on device (Task 5) fall back to `EXPO_PUBLIC_USE_RN_FETCH=1`.
- [ ] **Step 5:** Commit `chore(mobile): upgrade to Expo SDK 56`.

### Task 4: SDK 57, scene life cycle and the Xcode 27.2 image

**Files:**
- Modify: `apps/mobile/package.json`, `apps/mobile/app.json` (`enableSceneSupport`, `version` `1.3.0`), `apps/mobile/eas.json` (iOS image, and the Android image if SDK 57 documents a new one), `src/__tests__/eas-config.test.ts`, root `package.json` `engines.node` (only if `react-native` / `expo` now declare higher), `node-engine.test.ts` if so
- Create: `apps/mobile/plugins/with-single-window-scene.js`, `apps/mobile/src/__tests__/scene-config.test.ts`

**Interfaces:**
- Produces: `withSingleWindowScene(config)`, a config plugin (`withInfoPlist`). It sets `UIApplicationSceneManifest.UIApplicationSupportsMultipleScenes = false`, leaves the rest of the manifest Expo wrote untouched, and is listed after `expo-build-properties`. It also exports the pure `setSingleWindow(infoPlist): infoPlist` for the test.

- [ ] **Step 1: Write the failing tests.**
  - `eas-config.test.ts`: `it('should build iOS on the pinned Xcode 27.2 image')` expects `macos-tahoe-26.6-xcode-27.2`, and add `expect(image).not.toMatch(UNPINNED_IMAGE)`. This replaces "should leave the iOS build image unchanged".
  - `scene-config.test.ts`:
    - `it('should turn on the iOS scene life cycle')` checks that the build-properties `ios.enableSceneSupport` is `true`;
    - `it('should keep the app to one window')`: `setSingleWindow({ UIApplicationSceneManifest: { UIApplicationSupportsMultipleScenes: true, UISceneConfigurations: {x:1} } })` gives `UIApplicationSupportsMultipleScenes === false` with `UISceneConfigurations` kept;
    - `it('should list the single-window plugin after expo-build-properties')`.
  - Add `it('should be version 1.3.0')` on app.json.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:**
  - `npx expo install expo@^57.0.23 && npx expo install --fix`, and check `expo-build-properties` is ≥ 57.0.19.
  - Add `enableSceneSupport: true`, the plugin, the image and the version.
  - Check `node_modules/react-native/package.json` and `node_modules/expo/package.json` `engines.node`; if either needs more than 20.19.4, raise the root `engines` to match (`node-engine.test.ts` enforces it).
- [ ] **Step 4:** Run `pnpm --filter mobile test && pnpm type-check`. Expected: PASS.
- [ ] **Step 5:** `prebuild --clean`. Then confirm the generated iOS project:
  - `ios/*/Info.plist` has `UIApplicationSceneManifest` with `UIApplicationSupportsMultipleScenes` false;
  - `AppDelegate.swift` conforms to `ExpoReactNativeFactoryProvider`.

  If Expo's scene plugin refuses, fix it with our own plugin (allowed), with a test.
- [ ] **Step 6:** Commit `feat(mobile): upgrade to Expo SDK 57 with the iOS scene life cycle`.

### Task 5: Native builds and device verification

**Files:**
- Modify (as needed): `apps/mobile/plugins/with-ios-pod-build-fixes.js` and its test (drop the `fmt` C++17 part if a clean Release build with Xcode 27.2 succeeds without it; keep the deployment-target part if any pod still declares less than 16.4), and any fix Review Focus 1–2 needs, with its test.

**Interfaces:**
- Consumes: Task 4's SDK 57 app.

- [ ] **Step 1:** Build iOS Release with Xcode 27.2, first without the `fmt` fix, then with it if the build needs it. Record which. Update the plugin and its test to match. Then build the Release `export:embed` bundle (CLAUDE.md command). Expected: both succeed.
- [ ] **Step 2: iOS 27.2 simulator.**
  - The app launches with no scene error in the log.
  - In Info.plist, the scene manifest and single window are as Task 4 set them.
  - No `JSI SQLiteAdapter not available` warning.
- [ ] **Step 3: Deep links, cold and warm** (`xcrun simctl openurl`).
  - Links: `baseballcoaches://auth-callback…`, a game and a channel, each with the app killed first and then running.
  - Expected: the right screen, or the sign-in flow handling `auth-callback`.
  - On a cold-start failure: write a failing test where possible (a JS helper test, or a plugin test), fix it with a patch or plugin per Global Constraints, and repeat.
- [ ] **Step 3b: `openInTab`.** From Home, open a game in the Schedule tab before that tab has ever been opened. Expected: a back button leads to the Schedule list, as on SDK 54. If expo-router now handles this itself, simplify `openInTab` and keep its tests.
- [ ] **Step 4: Notification tap cold start.** Push a local notification with `data.kind: 'game'` through `xcrun simctl push`, kill the app, then tap it. Expected: the `notificationHref` route opens.
- [ ] **Step 5: Theme and keyboard.** More → Appearance, set to Dark then Light. The keyboard appearance, an Alert and the status bar follow. A text field scrolls clear of the keyboard.
- [ ] **Step 6: Oldest iOS available** (16.x or 17.x; download a runtime only if the owner OKs the download; otherwise state which). Launch, check deep links once, check the database through JSI.
- [ ] **Step 7: iPad simulator (iOS 27.2).** It launches as one window; there's no "New Window" in the app's app-switcher menu. The scorer and an `AppModal` render. Resize the window if the iPad allows it.
- [ ] **Step 8: Android emulator.** Release build, JSI, deep links cold and warm, the keyboard with the composer, an `AppModal`, back button.
- [ ] **Step 9: Offline survival, SDK 54 → 57, both platforms.** Install the main-branch SDK 54 build, record plays offline (or seed them as in Task 2 Step 5), then install the SDK 57 build over it. Expected: still signed in (where sign-in was possible), plays intact, sync with no gaps (if a backend sign-in is available). Otherwise the rows are intact, stated as the limit.
- [ ] **Step 10: A scoring session** (strikeout, walk, single, double play, End Game), the live viewer, and a document upload where a session can be had; state what couldn't be done locally.
- [ ] **Step 11:** Commit any fixes, e.g. `fix(mobile): <what> under the iOS scene life cycle`.

### Task 6: Documentation, full checks, review, PR

**Files:**
- Modify: `CLAUDE.md`

- [ ] **Step 1:** Rewrite every SDK 54 or old-architecture statement in CLAUDE.md:
  - the Architecture table row (Expo SDK 57, React Native 0.86, React 19.2.3, New Architecture);
  - Build bullets: the iOS image `macos-tahoe-26.6-xcode-27.2` and why (iOS 27 SDK, scene life cycle); the deployment target 16.4 and the devices dropped;
  - Local iOS / Android build notes: `fmt` per Task 5, the WatermelonDB JSI paragraph per Task 2, the old-architecture-only bullet replaced with a New Architecture and Reanimated 4 note;
  - a new bullet on the scene life cycle (single window, `with-single-window-scene`, plus any patches with "remove at SDK 58");
  - AppVersionWarning: `version` 1.3.0, the SDK 57 build.
- [ ] **Step 2:** Run `pnpm test && pnpm type-check && pnpm lint`. Expected: PASS. Paste the counts in the PR.
- [ ] **Step 3:** Run CodeRabbit: `~/.local/bin/coderabbit review --agent --committed --base main -c CLAUDE.md`. Fix real findings with tests, and commit.
- [ ] **Step 4:** Commit `docs: describe the mobile app on Expo SDK 57`. Push, and open the PR `chore(mobile): upgrade to Expo SDK 57 for the iOS 27 scene life cycle`. Its body lists:
  - the steps;
  - the fixes;
  - what was verified on which device;
  - what couldn't be verified locally;
  - after merge: the TestFlight build, then raise `MIN_SUPPORTED_MOBILE_VERSION` once 1.3.0 is on TestFlight.

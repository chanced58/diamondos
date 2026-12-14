# Expo SDK 57 and the UIKit scene life cycle — design

Date: 2026-12-13. Branch: `claude/dugout-os-sdk-upgrade-6601ed`.

## Intent

App Store Connect flagged build 15 (1.2.0) with **ITMS-90725**: from April 2027, uploads must be built with the iOS 27 SDK (Xcode 27). Build 15 was built on the pinned EAS image `macos-tahoe-26.5-xcode-26.6` (iOS 26.5 SDK).

Switching the image to Xcode 27 alone would ship a build that **crashes on launch on iOS 27**. Apps built with the iOS 27 SDK must adopt the UIKit scene life cycle. This was confirmed on 2026-12-13: a minimal UIKit app without a scene manifest, built against the iOS 27.2 SDK, was killed on an iOS 27.2 simulator with `Application failed to launch: UIScene life cycle is required for apps built with this SDK` (SIGTRAP). Expo SDK 54's template has no scene support. Expo first offers it in **SDK 57** (`ios.enableSceneSupport` in `expo-build-properties`); SDK 58 has it on by default.

The owner chose **Expo SDK 57 with `ios.enableSceneSupport`**, built on the EAS image **`macos-tahoe-26.6-xcode-27.2`**.

## Goals

- `apps/mobile` on Expo SDK 57 (React Native 0.86, React 19.2.3, expo ≥ 57.0.23, expo-build-properties ≥ 57.0.19), New Architecture.
- iOS uses the scene life cycle (`ios.enableSceneSupport: true`), and the production iOS build uses `macos-tahoe-26.6-xcode-27.2`.
- The app launches and works on iOS 27, and still works on the oldest iOS it supports.
- **Offline data survives the update.** Unsynced `game_events` in WatermelonDB on a device running 1.2.0 (SDK 54) are still there and sync after the new build is installed over it. This matters more than anything else here.
- WatermelonDB keeps opening through JSI on both platforms, with no fallback to the bridge adapter.
- Android keeps building (API 36, edge-to-edge, keyboard handling as today).
- Every existing test passes. Tests that pin SDK 54 facts are updated to the new facts, never deleted to go green.

## Non-goals

- SDK 58 and React Native 0.88. Revisit with the next yearly upgrade; WatermelonDB needs patches there (see Risks).
- Replacing WatermelonDB (op-sqlite, NitromelonDB, etc.).
- Adopting Reanimated directly, NativeTabs, Hermes-v1-specific work, or any feature work.
- Fixing the known pre-existing issues listed in PR #338 (the iOS channel composer under the keyboard, short-phone scorer overlap, Android FCM).

## Anti-goals (a failure even if it builds)

- Any path that wipes or skips the WatermelonDB database on update: a schema `version` change without a migration, or a new database file name.
- Bumping the WatermelonDB schema version for this work. It stays at 6.
- A build that launches on the simulator but loses cold-start deep links: the magic-link `baseballcoaches://auth-callback` and notification taps that cold-launch the app.
- Silently re-enabling the old architecture, or keeping a Reanimated 3 pin that only works by accident.

## Constraints

- **iOS minimum rises to 16.4** (required by SDK 56+). The `expo-build-properties` `ios.deploymentTarget` goes from `15.1` to `16.4`. iPhones that can't run iOS 16.4 (iPhone 6s, 7 and the first SE, which top out at iOS 15) stop receiving updates; 1.2.0 keeps working on them. This is forced by the SDK, not a choice.
- **Node:** the docs' version table lists Node 22.13 for SDK 57, while the changelogs only say 20.19.4. The builder checks `expo`'s and `react-native`'s declared `engines` after the install and raises the root `engines` and `node-engine.test.ts` only if they require it.
- **One SDK at a time**, as Expo recommends and as the SDK 51 → 54 upgrade did (PR #338): 55, then 56, then 57. Each step is its own commit (or a few), runs the tests, and runs `expo prebuild --clean` (SDK 57 cleans by default).
- pnpm isolated layout rules in CLAUDE.md still hold: anything Metro or Babel resolves from `apps/mobile` must be a direct dependency, and `@expo/metro-runtime` stays pinned to what expo-router needs.
- Old-architecture-only workarounds come out once they're no longer needed. Each is removed only after proving it isn't needed, never left as dead config:
  - the Reanimated 3 pin and its `expo.install.exclude` entry;
  - the `fmt` C++17 part of `plugins/with-ios-pod-build-fixes.js`, which exists because React Native was compiled from source. The deployment-target part stays if any pod still declares less than the app's target.
- Prebuild owns `ios/` and `android/`, which are not committed. Nothing is hand-edited in Xcode.

## Approaches considered

1. **SDK 57 + `enableSceneSupport`, stepping 55 → 56 → 57 (chosen).** This is what the owner asked for. React Native 0.86 still declares `RCTCxxBridge`, which WatermelonDB 0.28's iOS JSI installer casts to, so no WatermelonDB patch is expected. The trade-off is that the app is one SDK behind, and next year's upgrade meets the WatermelonDB question again.
2. **SDK 58.** Scenes are on by default and the support window is longer. But WatermelonDB 0.28 doesn't compile on React Native 0.88 without hand patches, and nobody has verified its JSI path there. That's too much risk to the offline scoring database. Rejected.
3. **Scene-support config plugin on SDK 54.** Stays on the old architecture. But it means writing and maintaining our own SceneDelegate and deep-link forwarding against an SDK Expo no longer supports. Rejected by the owner.

## Decisions

- **Target:** Expo SDK 57, latest 57.0.x patch (at least 57.0.23), with `expo install --fix` versions for every Expo-managed module.
- **Scenes:** `["expo-build-properties", { "ios": { "deploymentTarget": "16.4", "enableSceneSupport": true } }]`. Neither of our plugins rewrites `AppDelegate`, so Expo's plugin should apply cleanly.
- **Fixing scene breakage (owner's decision):** the builder may fix scene-related failures without stopping to ask. This covers a failing Expo scene plugin, cold-start `getInitialURL`, and a library using `keyWindow` or the app delegate window. Allowed fixes:
  - a pnpm patch (`patchedDependencies`), for example a backport of SDK 58's cold-start link fix;
  - a JS workaround;
  - our own config plugin in `apps/mobile/plugins/`.

  Each fix gets:
  - a test that fails without it;
  - a comment saying why it exists and that it goes at SDK 58;
  - a line in the PR description and in CLAUDE.md.

  Stop and ask only when the fix would touch the database, `game_events` or sync behavior.
- **One window, iPad kept (builder's call):** the app keeps `supportsTablet: true` (iPad already ships). It stays single-window: the scene manifest's `UIApplicationSupportsMultipleScenes` is false, enforced by a test or plugin assertion. A second window would start a second React instance on the same WatermelonDB file. Verification adds an iPad simulator check (launch, the scorer, a modal, a resized window if the iPad allows it).
- **EAS image:** `production.ios.image` = `macos-tahoe-26.6-xcode-27.2`. `eas-config.test.ts` pins the new value. The CLAUDE.md rule about not using `latest` or `sdk-*` aliases still holds: `latest` is an Xcode RC, and `sdk-57` is Xcode 26.6, which has no iOS 27 SDK.
- **Android image:** whatever SDK 57 documents (the page lists the per-SDK Android images). Keep it pinned, not an alias.
- **WatermelonDB:** `@nozbe/watermelondb` 0.28.0 with its own `@nozbe/sqlite` / `@nozbe/simdjson` versions (still direct dependencies, for the Android CMake build if it still needs them).
  - `plugins/with-watermelondb-android-jsi.js`, `src/db/android-jsi.ts` and their tests are removed **if** 0.28's own `WatermelonDBJSIPackage` installs JSI on Android under the New Architecture.
  - If 0.28 doesn't install JSI on its own there, keep an adapted plugin and say so.
  - The CLAUDE.md note already says to drop them at 0.28+.
- **Reanimated:** move to the Reanimated 4 / `react-native-worklets` versions SDK 57 bundles, in both `apps/mobile` and `packages/ui`, so there is still one NativeWind runtime (`single-nativewind-runtime.test.ts` keeps passing). Babel switches to `react-native-worklets/plugin` if Reanimated 4 requires it. Remove the `expo.install.exclude` entry.
- **NativeWind:** nativewind 4.2.7+ / react-native-css-interop 0.2.7+, which support the SDK 57 toolchain.
- **expo-router / React Navigation:** apply the SDK 56 change: expo-router no longer depends on `@react-navigation/*`. Six files import it today:
  - `src/navigation/open-in-tab.ts`, `NavigationThemeProvider.tsx` and `navigation-theme.ts`;
  - the tests for those, and `app/(tabs)/(home)/__tests__/index.test.tsx`.

  Use Expo's codemod `sdk-56-expo-router-react-navigation-replace`, or whatever expo-router now exports for themes and navigation.
- **`openInTab`:** keep its contract (a cross-tab push leaves the target tab's list underneath, with a back button). Re-verify it on the simulator, since expo-router changed focused-tab behavior in v55. If expo-router now does this natively, simplify `openInTab` and keep its tests.
- **fetch:** leave SDK 56's `expo/fetch` default on unless Supabase (auth refresh, Realtime, storage uploads) or `apiClient` (timeouts, `FormData` document uploads) misbehaves. In that case set `EXPO_PUBLIC_USE_RN_FETCH=1` in `.env.example` and the EAS environment, and document why.
- **Other SDK 55–57 breaks to sweep:**
  - expo-status-bar `backgroundColor` / `translucent` (none in app code today);
  - expo-file-system: `game-export.ts` uses `expo-file-system/legacy`, which is kept if it still exists, else moved to the new API;
  - `@expo/vector-icons` is no longer pulled in by `expo`; it's already a direct dependency;
  - app.json `newArchEnabled` and any removed fields;
  - the `Router` / `Route` type renames;
  - expo-notifications API changes.
- **Version:** `app.json` `version` → **1.3.0**. `MIN_SUPPORTED_MOBILE_VERSION` is not changed here (see AppVersionWarning: raise it only after the TestFlight build is available).

## Verification (what "done" means)

Run on an iOS 27.2 simulator (Release build), an iOS 16.4–17 simulator if one is installed (else the oldest runtime available, stated), and an Android emulator:

1. **Launches** with the scene life cycle on iOS 27.2, built with Xcode 27.2. Info.plist has a `UIApplicationSceneManifest`.
2. **Offline survival:** install the SDK 54 (1.2.0) build, sign in, score some pitches offline, then install the SDK 57 build over it. The app is still signed in, plays are intact and they sync with no gaps. Do this on both platforms, as PR #338 did.
3. **JSI:** WatermelonDB opens through JSI on both platforms. There's no "JSI SQLiteAdapter not available" warning.
4. **Deep links:** `baseballcoaches://auth-callback`, a game and a channel link open the right screen, both when the app is already running and **from a cold start**. Cold-start `Linking.getInitialURL()` under scenes is a known Expo issue that was fixed on SDK 58. If it reproduces on 57, fix it as described under "Fixing scene breakage".
10. **iPad simulator:** launches as one window; the scorer and a modal render. `UIApplicationSupportsMultipleScenes` is false in the built Info.plist.
5. **Notification taps:** a tap on a notification that cold-launches the app routes via `notificationHref` (a local notification is enough on the simulator).
6. **Theme and keyboard:**
   - Appearance pinning (System, Light, Dark, Dugout) still drives keyboards and alerts.
   - Android keyboard resize and `AppModal` behave as on SDK 54.
7. **A scoring session** (strikeout, walk, single, double play, End Game) finalizes, and Realtime live view and messages still update.
8. `pnpm test`, `pnpm type-check` and `pnpm lint` are green.
9. A Release `export:embed` bundle builds as documented in CLAUDE.md.

The TestFlight submission (`eas build -p ios --profile production --auto-submit`) is the owner's step after merge. Before it, the EAS `production` environment must have the same `EXPO_PUBLIC_*` values (unchanged).

## Risks

- **WatermelonDB on the New Architecture is unofficial.** The repo has been idle since August 2025. Community reports say 0.28 works on SDK 54 with the New Architecture and on React Native 0.83 with JSI. Check this **first**, at SDK 55: if the database doesn't open through JSI there, stop and bring it back to the owner before continuing.
- **Cold-start deep links under scenes on SDK 57** (above).
- **A third-party library still using the app delegate's window or `keyWindow`**, under scenes. Watch for the keyboard controller, the date picker and the image and document pickers.

## Left to the builder

- Commit granularity within each SDK step, the order of the sweep items, and the exact patch versions `expo install --fix` picks.
- Whether `with-ios-pod-build-fixes` survives in part or is deleted, decided by a clean build with and without it.
- CLAUDE.md updates. Every SDK 54 and old-architecture statement in it needs rewriting:
  - Architecture table, Commands → Build, Local iOS / Android builds;
  - the WatermelonDB JSI and Reanimated bullets;
  - AppVersionWarning (`version` 1.3.0);
  - the iOS deployment target bullet (16.4).

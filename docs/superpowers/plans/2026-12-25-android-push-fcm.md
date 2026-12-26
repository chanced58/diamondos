# Android push (FCM) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Android builds register for pushes, and pushes Expo rejects are reported.

**Architecture:** Keep Expo Push. EAS supplies `google-services.json` as a file variable read by
`app.config.js`; a pure helper reads Expo's per-message tickets for the edge function.

**Tech Stack:** Expo SDK 57, jest, Deno edge functions.

**Spec:** `docs/superpowers/specs/2026-12-25-android-push-fcm-design.md`

## Global Constraints

- No Firebase file, key or push token in the repo, logs or Error Log.
- iOS and local builds behave as before.

## Review Focus

- A 200 from Expo with an unreadable or short ticket list: not counted as sent, reported.
- Ticket messages can contain push tokens: only error codes are kept.
- Blank `GOOGLE_SERVICES_JSON`: treated as missing.

## Tasks

- [ ] **1. Build config** (`apps/mobile/build-env.js`, `app.config.js`, `src/__tests__/build-env.test.ts`,
  `src/__tests__/app-config.test.ts`): `assertBuildEnv(env)` also requires `GOOGLE_SERVICES_JSON` when
  `EAS_BUILD_PLATFORM === 'android'`; the config sets `android.googleServicesFile` when it is non-blank.
- [ ] **2. Channel first** (`apps/mobile/src/lib/notifications.ts` and its test): on Android,
  `setNotificationChannelAsync` runs before `requestPermissionsAsync`; iOS creates no channel.
- [ ] **3. Tickets** (`supabase/functions/_shared/expo-tickets.ts` and test, `push-notifications/index.ts`):
  `readExpoTickets(tokens: string[], body: unknown): { sent: string[]; unregistered: string[]; errorCounts: Record<string, number> }`.
- [ ] **4. Docs**: production runbook section, `CLAUDE.md` Android push and environment variable entries.
- [ ] **5. Verify**: mobile jest, type-check, lint, edge function tests; then CodeRabbit.

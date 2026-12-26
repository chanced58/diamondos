# Android push notifications (Firebase Cloud Messaging)

Status: approved 2026-12-25

## Why

Android delivers pushes only through Firebase Cloud Messaging (FCM). Without it the
Android app can't get a push token, so coaches and parents on Android would miss
message alerts and practice reminders.

## Goals

- An Android build registers for pushes and receives them.
- A push Expo rejects is reported in the Error Log, not counted as sent.

## Non-goals

- Google Play submission, new notification types, or any change to who gets a push.
- Firebase for anything but message delivery.

## Approaches

1. **Expo Push with FCM credentials (picked).** The app and server already use Expo Push.
2. Sending to FCM directly: a second sending path to maintain, for no gain.

For `google-services.json`: an EAS file variable (picked), or committing it. Google doesn't
treat the file as secret, but it holds an API key and the repo rule is not to commit those.

## Design

1. `app.config.js` sets `android.googleServicesFile` from the `GOOGLE_SERVICES_JSON`
   environment variable, an EAS file variable whose value is a path on the build worker.
   Unset leaves the config unchanged.
2. `build-env.js` fails an Android EAS build without `GOOGLE_SERVICES_JSON`. iOS and local
   builds are unaffected.
3. `registerForPushNotifications` creates the Android channel before asking for permission.
4. `push-notifications` reads Expo's ticket for each message: only `ok` tickets count as
   sent, `DeviceNotRegistered` tokens are deleted, and other errors are reported as
   `edge.push` with error codes and counts, never tokens.
5. Tests for each, and setup steps in the production runbook and `CLAUDE.md`.

## Limits

Expo reports some failures only in receipts, available minutes after sending. Reading
receipts needs stored ticket ids and a scheduled job, so it is left out. Tickets may
therefore miss some credential errors and uninstalled apps; the first Android test must
check the receipt by hand.

## Set up by hand

- A Firebase project with Android app `com.baseballcoachesapp`; its `google-services.json`
  saved as the EAS `production` file variable `GOOGLE_SERVICES_JSON`.
- An FCM V1 service account key uploaded to EAS credentials. Secret: never in the repo.
- A new Android build, and `push-notifications` redeployed.

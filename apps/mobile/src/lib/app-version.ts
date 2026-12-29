import Constants from 'expo-constants';
import * as Updates from 'expo-updates';
import { requireOptionalNativeModule } from 'expo';

/** The app's version from app.json, sent with every API call and error report. */
export const APP_VERSION: string | null = Constants.expoConfig?.version ?? null;

/**
 * The over-the-air update that is running, as an EAS update ID. Null for the
 * code the build shipped with, and in development.
 */
export const UPDATE_ID: string | null = Updates.isEmbeddedLaunch ? null : Updates.updateId;

/**
 * The store or TestFlight build number. Read from the native module that
 * expo-notifications already puts in every build: adding expo-application as a
 * dependency would change the native fingerprint (native-runtime.json).
 */
export const BUILD_NUMBER: string | null =
  requireOptionalNativeModule<{ nativeBuildVersion?: string | null }>('ExpoApplication')?.nativeBuildVersion ?? null;

/** "1.3.9 (build 57)", for a person to read out. */
export function versionLabel(version = APP_VERSION, buildNumber = BUILD_NUMBER): string {
  const name = version ?? 'Unknown';
  return buildNumber ? `${name} (build ${buildNumber})` : name;
}

import Constants from 'expo-constants';
import * as Updates from 'expo-updates';

/** The app's version from app.json, sent with every API call and error report. */
export const APP_VERSION: string | null = Constants.expoConfig?.version ?? null;

/**
 * The over-the-air update that is running, as an EAS update ID. Null for the
 * code the build shipped with, and in development.
 */
export const UPDATE_ID: string | null = Updates.isEmbeddedLaunch ? null : Updates.updateId;

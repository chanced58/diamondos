/**
 * Build-time guard for the env vars the app cannot start without.
 *
 * Expo inlines `EXPO_PUBLIC_*` values into the JS bundle when it is built, so
 * a build made without them still succeeds — and then every launch dies with
 * "supabaseUrl is required" before the first screen (TestFlight build 4).
 * Failing the build is far cheaper than shipping that.
 *
 * Checked for EAS builds (`EAS_BUILD=true` on the build worker) and for
 * over-the-air updates, whose bundle is made on the publisher's machine:
 * `eas update --environment` runs `expo export` with `.env` files off
 * (`EXPO_NO_DOTENV=1`). Both `eas build` and `eas update` first read the config
 * with `expo config`, .env files off too, before they have the environment's
 * variables, so that must pass without them. Local `expo start` / Xcode runs read `.env.local`, and a
 * developer without one should still be able to evaluate the config.
 */

// EXPO_PUBLIC_API_BASE_URL is the deployed web app: without it the app still
// launches, but games ended offline never finalize and every `/api/m/v1`
// screen (bootstrap capabilities included) is dead.
const REQUIRED_BUILD_ENV = [
  'EXPO_PUBLIC_SUPABASE_URL',
  'EXPO_PUBLIC_SUPABASE_ANON_KEY',
  'EXPO_PUBLIC_API_BASE_URL',
];

// An EAS file variable: its value is the path of google-services.json on the
// build worker. Without it an Android build works but can never get a push token.
const REQUIRED_ANDROID_BUILD_ENV = ['GOOGLE_SERVICES_JSON'];

function assertBuildEnv(env, argv = process.argv) {
  const isBuild = env.EAS_BUILD === 'true';
  const isUpdate = !isBuild && env.EXPO_NO_DOTENV === '1' && argv.includes('export');
  if (!isBuild && !isUpdate) return;

  const required =
    isBuild && env.EAS_BUILD_PLATFORM === 'android'
      ? [...REQUIRED_BUILD_ENV, ...REQUIRED_ANDROID_BUILD_ENV]
      : REQUIRED_BUILD_ENV;
  const missing = required.filter((name) => !String(env[name] ?? '').trim());
  if (missing.length === 0) return;

  throw new Error(
    `EAS ${isBuild ? 'build' : 'update'} is missing required environment variables: ${missing.join(', ')}.\n` +
      'Without them the app crashes on launch, cannot reach the web API or (Android) never ' +
      'receives pushes. Add them to this ' +
      "build profile's EAS environment (expo.dev → Project → Environment variables, " +
      'or `eas env:create`) and run it again.',
  );
}

module.exports = { REQUIRED_BUILD_ENV, assertBuildEnv };

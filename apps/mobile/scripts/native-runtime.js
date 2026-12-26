/**
 * Keeps over-the-air updates off builds that can't run them.
 *
 * An update reaches every build with the same app version (`runtimeVersion`
 * policy `appVersion`). So a version stands for one native project and one
 * WatermelonDB schema: an update that calls a native module the build doesn't
 * have crashes it, and rolling an update back across a schema change makes
 * WatermelonDB reset the device database, unsynced plays included.
 *
 * `native-runtime.json` records the version with the native fingerprint and
 * schema version it stands for. `check` (CI, and before every publish) fails
 * when either changed without a new version.
 *
 *   pnpm --filter mobile runtime:check
 *   pnpm --filter mobile runtime:record                 after raising `version`
 *   pnpm --filter mobile runtime:record --unreleased    same version, and no build of it was ever installed
 */
const fs = require('node:fs');
const path = require('node:path');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const RECORD_FILE = path.join(PROJECT_ROOT, 'native-runtime.json');
const PLATFORMS = ['android', 'ios'];

/** True when `version` is a later x.y.z than `other`. */
function isLaterVersion(version, other) {
  const left = version.split('.').map(Number);
  const right = other.split('.').map(Number);
  for (let index = 0; index < 3; index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return difference > 0;
  }
  return false;
}

/** What differs between two runtimes besides the version, in words. */
function runtimeChanges(recorded, current) {
  const changes = PLATFORMS.filter(
    (platform) => recorded.fingerprint[platform] !== current.fingerprint[platform],
  ).map((platform) => `the ${platform} native project`);
  if (recorded.schemaVersion !== current.schemaVersion) {
    changes.push(`the WatermelonDB schema (${recorded.schemaVersion} to ${current.schemaVersion})`);
  }
  return changes;
}

/** Null when the record matches this checkout, else what to do about it. */
function checkProblem(recorded, current) {
  const changes = runtimeChanges(recorded, current);
  if (recorded.version === current.version && changes.length === 0) return null;
  if (recorded.version === current.version) {
    return (
      `${changes.join(' and ')} changed, but app.json is still version ${current.version}. ` +
      'An over-the-air update from here could crash builds already installed, or wipe their unsynced plays. ' +
      'Raise "version" in app.json, then run: pnpm --filter mobile runtime:record'
    );
  }
  return (
    `native-runtime.json is for version ${recorded.version}, app.json is ${current.version}. ` +
    'Run: pnpm --filter mobile runtime:record'
  );
}

/** Null when `current` may replace the record, else why not. */
function recordProblem(recorded, current, { unreleased = false } = {}) {
  if (recorded.version === current.version) {
    if (runtimeChanges(recorded, current).length === 0 || unreleased) return null;
    return (
      `Version ${current.version} already stands for another native project or schema. ` +
      'Raise "version" in app.json, or pass --unreleased if no build of it was ever installed.'
    );
  }
  if (isLaterVersion(current.version, recorded.version)) return null;
  return `Version ${current.version} is older than the recorded ${recorded.version}.`;
}

function readSchemaVersion(source) {
  const versions = [...source.matchAll(/^ {2}version: (\d+),$/gm)];
  if (versions.length !== 1) {
    throw new Error('Could not read the version in src/db/schema.ts; update readSchemaVersion.');
  }
  return Number(versions[0][1]);
}

/**
 * What the native project is built from. Left out: the app version (it is the
 * thing being checked), scripts, .gitignore, eas.json and build-env.js, none of
 * which change the native code, and the Firebase file, which only EAS builds have.
 */
async function fingerprintPlatform(platform) {
  const { createFingerprintAsync, SourceSkips } = require('@expo/fingerprint');
  const previous = process.env.GOOGLE_SERVICES_JSON;
  delete process.env.GOOGLE_SERVICES_JSON;
  try {
    const fingerprint = await createFingerprintAsync(PROJECT_ROOT, {
      platforms: [platform],
      silent: true,
      ignorePaths: ['eas.json', '.easignore', 'build-env.js'],
      sourceSkips:
        SourceSkips.ExpoConfigVersions |
        SourceSkips.PackageJsonScriptsAll |
        SourceSkips.GitIgnore,
    });
    // The library swallows autolinking failures; without this a broken install
    // would only look like a native change.
    const autolinked = `expoAutolinkingConfig:${platform}`;
    if (!fingerprint.sources.some((source) => source.id === autolinked)) {
      throw new Error(`Expo autolinking found nothing for ${platform}. Run pnpm install and try again.`);
    }
    return fingerprint;
  } finally {
    if (previous !== undefined) process.env.GOOGLE_SERVICES_JSON = previous;
  }
}

async function readCurrentRuntime() {
  const appJson = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, 'app.json'), 'utf8'));
  const schemaSource = fs.readFileSync(path.join(PROJECT_ROOT, 'src/db/schema.ts'), 'utf8');
  const fingerprint = {};
  for (const platform of PLATFORMS) fingerprint[platform] = (await fingerprintPlatform(platform)).hash;
  return {
    version: appJson.expo.version,
    schemaVersion: readSchemaVersion(schemaSource),
    fingerprint,
  };
}

function readRecord() {
  return JSON.parse(fs.readFileSync(RECORD_FILE, 'utf8'));
}

/** Throws unless the record matches this checkout. */
async function assertRuntimeRecorded() {
  const problem = checkProblem(readRecord(), await readCurrentRuntime());
  if (problem) throw new Error(problem);
}

async function main([command, ...flags]) {
  if (command === 'check') {
    await assertRuntimeRecorded();
    console.log(`native-runtime.json matches version ${readRecord().version}.`);
    return;
  }
  if (command === 'record') {
    const current = await readCurrentRuntime();
    const problem = fs.existsSync(RECORD_FILE)
      ? recordProblem(readRecord(), current, { unreleased: flags.includes('--unreleased') })
      : null;
    if (problem) throw new Error(problem);
    fs.writeFileSync(RECORD_FILE, `${JSON.stringify(current, null, 2)}\n`);
    console.log(`Recorded version ${current.version}.`);
    return;
  }
  if (command === 'sources') {
    // Every input, to compare two machines or commits when a check fails.
    for (const platform of PLATFORMS) {
      const { sources } = await fingerprintPlatform(platform);
      for (const source of sources) console.log(platform, source.hash, source.filePath ?? source.id);
    }
    return;
  }
  throw new Error('Usage: node scripts/native-runtime.js check|record [--unreleased]|sources');
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { assertRuntimeRecorded, checkProblem, isLaterVersion, readSchemaVersion, recordProblem };

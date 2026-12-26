/**
 * Keeps over-the-air updates off builds that can't run them.
 *
 * An update that calls a native module the build doesn't have crashes it, and
 * rolling an update back across a schema change makes WatermelonDB reset the
 * device database, unsynced plays included. So `native-runtime.json` records
 * the native project and WatermelonDB schema an app version stands for, and
 * the runtime version updates are matched by is made from it
 * (runtime-version.js). `check` fails when the record doesn't describe this
 * checkout; it runs in CI, before every publish and in every EAS build.
 *
 *   pnpm --filter mobile runtime:check
 *   pnpm --filter mobile runtime:record                 after raising `version`
 *   pnpm --filter mobile runtime:record --unreleased    same version, and no build of it was ever installed
 */
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const Module = require('node:module');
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

/** Set when tables or columns changed but the schema version didn't, so devices would never migrate. */
function unversionedSchemaProblem(recorded, current) {
  if (recorded.schemaVersion !== current.schemaVersion) return null;
  if (recorded.schemaSignature === current.schemaSignature) return null;
  return (
    `The tables or columns in src/db/schema.ts changed, but it is still version ${current.schemaVersion}, ` +
    'so installed apps would keep their old tables. Raise its version and add the step to src/db/migrations.ts.'
  );
}

/** Null when the record matches this checkout, else what to do about it. */
function checkProblem(recorded, current) {
  const schemaProblem = unversionedSchemaProblem(recorded, current);
  if (schemaProblem) return schemaProblem;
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
  const schemaProblem = unversionedSchemaProblem(recorded, current);
  if (schemaProblem && !unreleased) return schemaProblem;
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

function byName(left, right) {
  return left.name < right.name ? -1 : Number(left.name > right.name);
}

/**
 * The version in the WatermelonDB schema source, and a hash of its tables and
 * columns that comments, formatting and order don't change.
 */
function readSchema(source) {
  const { ModuleKind, transpileModule } = require('typescript');
  const { outputText } = transpileModule(source, { compilerOptions: { module: ModuleKind.CommonJS } });
  const passThrough = (definition) => definition;
  const schemaModule = new Module('schema.ts');
  schemaModule.require = (id) => {
    if (id === '@nozbe/watermelondb') return { appSchema: passThrough, tableSchema: passThrough };
    throw new Error(`src/db/schema.ts imports ${id}; teach readSchema (scripts/native-runtime.js) about it.`);
  };
  schemaModule._compile(outputText, 'schema.ts');
  const { version, tables } = schemaModule.exports.schema;
  const definition = tables
    .map(({ columns, ...table }) => ({
      ...table,
      columns: columns
        .map((column) => Object.fromEntries(Object.entries(column).sort()))
        .sort(byName),
    }))
    .sort(byName);
  const signature = createHash('sha256').update(JSON.stringify(definition)).digest('hex').slice(0, 40);
  return { version, signature };
}

// Files the config loads that don't change the native code. The record is one
// of them: hashing it would make the fingerprint depend on itself.
const NOT_NATIVE = ['eas.json', '.easignore', 'build-env.js', 'runtime-version.js', 'native-runtime.json'];
// EAS_BUILD makes app.config.js demand the build's variables, and only EAS
// builds have the Firebase file. Neither may change the fingerprint.
const BUILD_ONLY_ENV = ['EAS_BUILD', 'GOOGLE_SERVICES_JSON'];

async function withoutEnv(names, work) {
  const saved = names.filter((name) => name in process.env).map((name) => [name, process.env[name]]);
  for (const name of names) delete process.env[name];
  try {
    return await work();
  } finally {
    for (const [name, value] of saved) process.env[name] = value;
  }
}

/** What the native project is built from, less the app and runtime versions, which are what is checked. */
async function fingerprintPlatform(platform) {
  const { createFingerprintAsync, SourceSkips } = require('@expo/fingerprint');
  const fingerprint = await withoutEnv(BUILD_ONLY_ENV, () =>
    createFingerprintAsync(PROJECT_ROOT, {
      platforms: [platform],
      silent: true,
      ignorePaths: NOT_NATIVE,
      sourceSkips:
        SourceSkips.ExpoConfigVersions |
        SourceSkips.ExpoConfigRuntimeVersionIfString |
        SourceSkips.PackageJsonScriptsAll |
        SourceSkips.GitIgnore,
    }),
  );
  // The library swallows failures to read either; without this a broken
  // install would only look like a native change.
  for (const id of ['expoConfig', `expoAutolinkingConfig:${platform}`]) {
    if (!fingerprint.sources.some((source) => source.id === id)) {
      throw new Error(`Could not read ${id} for the ${platform} fingerprint. Run pnpm install and try again.`);
    }
  }
  return fingerprint;
}

async function readCurrentRuntime() {
  const appJson = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, 'app.json'), 'utf8'));
  const schema = readSchema(fs.readFileSync(path.join(PROJECT_ROOT, 'src/db/schema.ts'), 'utf8'));
  const fingerprint = {};
  for (const platform of PLATFORMS) fingerprint[platform] = (await fingerprintPlatform(platform)).hash;
  return {
    version: appJson.expo.version,
    schemaVersion: schema.version,
    schemaSignature: schema.signature,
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
  // Runs after every install. On an EAS worker that is before prebuild and
  // bundling, so a build that would misstate what it can run stops here.
  if (command === 'check-build' && process.env.EAS_BUILD !== 'true') return;
  if (command === 'check' || command === 'check-build') {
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
  throw new Error('Usage: node scripts/native-runtime.js check|check-build|record [--unreleased]|sources');
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { assertRuntimeRecorded, checkProblem, isLaterVersion, readSchema, recordProblem };

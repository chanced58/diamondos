/**
 * Publishes an over-the-air update, after checking it is safe to send.
 *
 *   pnpm --filter mobile update:publish --channel preview --message "Fix ..."
 *   pnpm --filter mobile update:publish --channel production --message "Fix ..." --rollout 10
 *
 * Always goes through here rather than `eas update`: without `--environment`
 * that command bundles whatever this machine's .env.local says, and nothing
 * else stops an update that needs native code the installed builds don't have.
 */
const { execFileSync, spawnSync } = require('node:child_process');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { assertRuntimeRecorded } = require('./native-runtime');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const CHANNELS = ['preview', 'production'];
const REPO_ROOT = path.resolve(PROJECT_ROOT, '../..');
// Named, since a clone may be set up to fetch main only. With --prune, a
// deleted release branch stops counting.
const RELEASED_REFSPECS = [
  '+refs/heads/main:refs/remotes/origin/main',
  '+refs/heads/release/*:refs/remotes/origin/release/*',
];

/** Null when the options can be published, else what is wrong with them. */
function optionsProblem({ channel, message, rollout }) {
  if (!CHANNELS.includes(channel)) return `--channel must be ${CHANNELS.join(' or ')}.`;
  if (!message?.trim()) return '--message is required: say what the update fixes.';
  if (rollout !== undefined && !/^([1-9]\d?|100)$/.test(rollout)) {
    return '--rollout must be a whole number from 1 to 100.';
  }
  return null;
}

/** Null when this commit may be published to the channel, else why not. */
function commitProblem({ channel, dirty, releasedBranches }) {
  if (dirty) return 'Commit or discard your changes first: an update must match a commit.';
  if (channel === 'production' && releasedBranches.length === 0) {
    return 'Production updates come from a commit on origin/main or origin/release/*. Merge this one first.';
  }
  return null;
}

/** Arguments for `eas`. The environment is always given, so .env files are never read. */
function easUpdateArgs({ channel, message, rollout }) {
  const args = ['update', '--channel', channel, '--environment', 'production', '--message', message];
  return rollout === undefined ? args : [...args, '--rollout-percentage', rollout];
}

/**
 * The caller's environment without its EXPO_PUBLIC_* values. EAS adds its own
 * on top of what it inherits, so one exported in this shell would fill in for
 * a variable EAS is missing, and point every phone at the wrong backend.
 */
function publishEnv(env) {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !name.startsWith('EXPO_PUBLIC_')));
}

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

/** The branches on origin, main or release/*, that hold this checkout's commit right now. */
function findReleasedBranches(cwd) {
  git(cwd, 'fetch', '--quiet', '--prune', 'origin', ...RELEASED_REFSPECS);
  const refs = git(
    cwd, 'for-each-ref', '--contains', 'HEAD', '--format=%(refname:short)',
    'refs/remotes/origin/main', 'refs/remotes/origin/release/',
  );
  return refs === '' ? [] : refs.split('\n');
}

/** Runs a command to completion with its output shown; throws unless it succeeds. */
function run(command, args, options) {
  const result = spawnSync(command, args, { stdio: 'inherit', ...options });
  if (result.error) throw new Error(`Could not run ${command}: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`${command} ${args[0]} failed. Nothing more was done.`);
}

async function main(argv) {
  const { values: options } = parseArgs({
    args: argv,
    options: {
      channel: { type: 'string' },
      message: { type: 'string', short: 'm' },
      rollout: { type: 'string' },
    },
  });
  const badOptions = optionsProblem(options);
  if (badOptions) throw new Error(badOptions);

  const badCommit = commitProblem({
    channel: options.channel,
    dirty: git(PROJECT_ROOT, 'status', '--porcelain') !== '',
    // Only production needs origin; a preview can be published without reaching it.
    releasedBranches: options.channel === 'production' ? findReleasedBranches(PROJECT_ROOT) : [],
  });
  if (badCommit) throw new Error(badCommit);

  // The bundle is made from node_modules, which a pull or a branch switch leaves behind.
  run('pnpm', ['install', '--frozen-lockfile'], { cwd: REPO_ROOT });
  await assertRuntimeRecorded();
  run('eas', easUpdateArgs(options), { cwd: PROJECT_ROOT, env: publishEnv(process.env) });
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { commitProblem, easUpdateArgs, findReleasedBranches, optionsProblem, publishEnv };

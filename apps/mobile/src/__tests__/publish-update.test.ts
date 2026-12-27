import { execFileSync } from 'child_process';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { commitProblem, easUpdateArgs, findReleasedBranches, optionsProblem, publishEnv } = require('../../scripts/publish-update');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { assertBuildEnv } = require('../../build-env');

const OPTIONS = { channel: 'production', message: 'Fix the count' };

describe('publishing an over-the-air update', () => {
  it('should need a known channel, a message and a valid rollout', () => {
    expect(optionsProblem(OPTIONS)).toBeNull();
    expect(optionsProblem({ ...OPTIONS, channel: 'prod' })).toMatch(/--channel/);
    expect(optionsProblem({ ...OPTIONS, channel: undefined })).toMatch(/--channel/);
    expect(optionsProblem({ ...OPTIONS, message: ' ' })).toMatch(/--message/);
  });

  it.each(['0', '101', '5.5', 'ten'])('should refuse a rollout of %s', (rollout) => {
    expect(optionsProblem({ ...OPTIONS, rollout })).toMatch(/--rollout/);
  });

  it.each(['1', '10', '100'])('should accept a rollout of %s', (rollout) => {
    expect(optionsProblem({ ...OPTIONS, rollout })).toBeNull();
  });

  it('should refuse uncommitted changes on any channel', () => {
    expect(commitProblem({ channel: 'preview', dirty: true, releasedBranches: [] })).toMatch(/Commit/);
  });

  it('should publish to production only from main or a release branch', () => {
    const production = { channel: 'production', dirty: false };
    expect(commitProblem({ ...production, releasedBranches: ['origin/main'] })).toBeNull();
    expect(commitProblem({ ...production, releasedBranches: ['origin/release/1.3.9'] })).toBeNull();
    expect(commitProblem({ ...production, releasedBranches: [] })).toMatch(/origin\/main/);
  });

  it('should publish any commit to preview', () => {
    expect(commitProblem({ channel: 'preview', dirty: false, releasedBranches: [] })).toBeNull();
  });

  it('should always name the environment, so .env.local is never bundled', () => {
    expect(easUpdateArgs(OPTIONS)).toEqual([
      'update', '--channel', 'production', '--environment', 'production', '--message', 'Fix the count',
    ]);
    expect(easUpdateArgs({ ...OPTIONS, rollout: '10' }).slice(-2)).toEqual(['--rollout-percentage', '10']);
  });
});

describe('the environment an update is bundled in', () => {
  it("should not let this shell's values stand in for ones missing on EAS", () => {
    const shell = {
      PATH: '/bin',
      EXPO_TOKEN: 'token',
      EXPO_PUBLIC_SUPABASE_URL: 'https://staging.example',
      EXPO_PUBLIC_SUPABASE_ANON_KEY: 'staging',
      EXPO_PUBLIC_API_BASE_URL: 'https://staging.example',
    };
    expect(publishEnv(shell)).toEqual({ PATH: '/bin', EXPO_TOKEN: 'token' });
    // As eas update runs it when EAS holds none of them.
    expect(() => assertBuildEnv({ ...publishEnv(shell), EXPO_NO_DOTENV: '1' }, ['node', 'expo', 'export'])).toThrow(/EXPO_PUBLIC_SUPABASE_URL/);
  });
});

describe('branches a production update may come from', () => {
  let root: string;
  let clone: string;
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, stdio: 'pipe' });

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'publish-update-'));
    clone = join(root, 'clone');
    git(root, 'init', '--quiet', '--bare', '--initial-branch=main', 'origin.git');
    git(root, 'clone', '--quiet', 'origin.git', 'clone');
    git(clone, 'checkout', '--quiet', '-B', 'main');
    git(clone, 'commit', '--quiet', '--allow-empty', '-m', 'one');
    git(clone, 'push', '--quiet', 'origin', 'main');
    // Some clones of this repository fetch main only.
    git(clone, 'config', 'remote.origin.fetch', '+refs/heads/main:refs/remotes/origin/main');
    git(clone, 'checkout', '--quiet', '-b', 'work');
    git(clone, 'commit', '--quiet', '--allow-empty', '-m', 'two');
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('should not count a feature branch', () => {
    git(clone, 'push', '--quiet', 'origin', 'work', 'work:main-copy');
    expect(findReleasedBranches(clone)).toEqual([]);
  });

  it('should count main', () => {
    git(clone, 'push', '--quiet', 'origin', 'work:main');
    expect(findReleasedBranches(clone)).toEqual(['origin/main']);
  });

  it('should count a release branch until it is deleted', () => {
    git(clone, 'push', '--quiet', 'origin', 'work:release/1.3.9');
    expect(findReleasedBranches(clone)).toEqual(['origin/release/1.3.9']);

    git(join(root, 'origin.git'), 'branch', '-D', 'release/1.3.9');
    expect(findReleasedBranches(clone)).toEqual([]);
  });
});

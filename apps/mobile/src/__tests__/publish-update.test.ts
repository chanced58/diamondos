export {};

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { commitProblem, easUpdateArgs, optionsProblem } = require('../../scripts/publish-update');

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
    expect(commitProblem({ channel: 'preview', dirty: true, remoteBranches: [] })).toMatch(/Commit/);
  });

  it('should publish to production only from main or a release branch', () => {
    const production = { channel: 'production', dirty: false };
    expect(commitProblem({ ...production, remoteBranches: ['origin/main'] })).toBeNull();
    expect(commitProblem({ ...production, remoteBranches: ['origin/release/1.3.9'] })).toBeNull();
    expect(commitProblem({ ...production, remoteBranches: ['origin/main-copy', ''] })).toMatch(/origin\/main/);
  });

  it('should publish any commit to preview', () => {
    expect(commitProblem({ channel: 'preview', dirty: false, remoteBranches: [''] })).toBeNull();
  });

  it('should always name the environment, so .env.local is never bundled', () => {
    expect(easUpdateArgs(OPTIONS)).toEqual([
      'update', '--channel', 'production', '--environment', 'production', '--message', 'Fix the count',
    ]);
    expect(easUpdateArgs({ ...OPTIONS, rollout: '10' }).slice(-2)).toEqual(['--rollout-percentage', '10']);
  });
});

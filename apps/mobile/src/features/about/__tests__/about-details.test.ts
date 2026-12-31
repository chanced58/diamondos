import { aboutSections, aboutText, supportEmailUrl, type AboutInput } from '../about-details';

const NOW = Date.UTC(2026, 11, 27, 18, 0, 0);
const INPUT: AboutInput = {
  version: '1.3.9 (build 57)',
  updateId: 'a1b2c3d4-0000-4000-8000-000000000001',
  phone: 'iOS 27.3',
  deviceId: '6f0e0000-0000-4000-8000-000000000002',
  email: 'coach@example.com',
  teamName: 'Hawks',
  teamRole: 'head_coach',
  lastSyncedAt: NOW - 2 * 60_000,
  isOffline: false,
  waitingPlays: 3,
  syncProblem: null,
};

function valueOf(label: string, overrides: Partial<AboutInput> = {}) {
  return aboutSections({ ...INPUT, ...overrides }, NOW)
    .flatMap((section) => section.rows)
    .find((row) => row.label === label)?.value;
}

describe('aboutSections', () => {
  it('should describe the app, the account and the sync', () => {
    expect(valueOf('Version')).toBe('1.3.9 (build 57)');
    expect(valueOf('Update')).toBe(INPUT.updateId);
    expect(valueOf('Team')).toBe('Hawks · Head Coach');
    expect(valueOf('Last synced')).toBe('2 minutes ago');
    expect(valueOf('Waiting to send')).toBe('3 plays');
  });

  it('should say Unknown for what the phone could not give', () => {
    expect(valueOf('Device ID', { deviceId: null })).toBe('Unknown');
    expect(valueOf('Signed in as', { email: null })).toBe('Unknown');
  });

  it('should name the original build when no update is running, and no team when there is none', () => {
    expect(valueOf('Update', { updateId: null })).toBe('Original build');
    expect(valueOf('Team', { teamName: null, teamRole: null })).toBe('No team');
  });

  it.each([
    [0, 'Just now'],
    [60_000, '1 minute ago'],
    [3 * 3_600_000, '3 hours ago'],
    [48 * 3_600_000, '2 days ago'],
    [-5_000, 'Just now'],
  ])('should describe a sync %d ms ago as %s', (ago, text) => {
    expect(valueOf('Last synced', { lastSyncedAt: NOW - ago })).toBe(text);
  });

  it('should say when nothing has synced since the app opened, and when the phone is offline', () => {
    expect(valueOf('Last synced', { lastSyncedAt: null, isOffline: true })).toBe('Not since the app opened · offline');
  });

  it('should count waiting plays in words', () => {
    expect(valueOf('Waiting to send', { waitingPlays: 0 })).toBe('Nothing');
    expect(valueOf('Waiting to send', { waitingPlays: 1 })).toBe('1 play');
  });

  it('should show a sync problem only when there is one', () => {
    expect(valueOf('Sync problem')).toBeUndefined();
    expect(valueOf('Sync problem', { syncProblem: 'permission denied' })).toBe('permission denied');
  });
});

describe('aboutText', () => {
  it('should list every row with the exact sync time', () => {
    const text = aboutText(aboutSections(INPUT, NOW));
    expect(text).toContain('Version: 1.3.9 (build 57)');
    expect(text).toContain(`Device ID: ${INPUT.deviceId}`);
    expect(text).toContain('Last synced: 2026-12-27T17:58:00.000Z');
    expect(text).not.toContain('minutes ago');
  });

  it('should keep that the phone is offline', () => {
    expect(aboutText(aboutSections({ ...INPUT, isOffline: true }, NOW))).toContain('Last synced: 2026-12-27T17:58:00.000Z · offline');
  });
});

describe('supportEmailUrl', () => {
  it('should address support with the details in the body, encoded', () => {
    const url = supportEmailUrl('Team: A&B #1');
    expect(url.startsWith('mailto:support@inninglink.com?subject=InningLink%20help&body=')).toBe(true);
    expect(decodeURIComponent(url.split('body=')[1]!)).toContain('Team: A&B #1');
    expect(url.split('body=')[1]).not.toMatch(/[&#\n]/);
  });
});

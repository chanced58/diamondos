import { SUPPORT_EMAIL, TEAM_ROLE_LABELS } from '@baseball/shared';

export { SUPPORT_EMAIL } from '@baseball/shared';

const UNKNOWN = 'Unknown';
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

export interface AboutInput {
  version: string;
  /** The over-the-air update running; null for the code the build shipped with. */
  updateId: string | null;
  phone: string;
  deviceId: string | null;
  email: string | null;
  teamName: string | null;
  teamRole: string | null;
  lastSyncedAt: number | null;
  isOffline: boolean;
  waitingPlays: number;
  syncProblem: string | null;
}

export interface AboutRow {
  label: string;
  value: string;
  /** What the shared text says instead, where the screen's wording would go stale. */
  sharedValue?: string;
}

export interface AboutSection {
  title: string;
  rows: AboutRow[];
}

function countOf(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

function timeAgo(then: number, now: number): string {
  const elapsed = now - then;
  if (elapsed < MINUTE_MS) return 'Just now';
  if (elapsed < HOUR_MS) return `${countOf(Math.floor(elapsed / MINUTE_MS), 'minute')} ago`;
  if (elapsed < DAY_MS) return `${countOf(Math.floor(elapsed / HOUR_MS), 'hour')} ago`;
  return `${countOf(Math.floor(elapsed / DAY_MS), 'day')} ago`;
}

function teamLabel({ teamName, teamRole }: AboutInput): string {
  if (!teamName) return 'No team';
  if (!teamRole) return teamName;
  return `${teamName} · ${(TEAM_ROLE_LABELS as Record<string, string>)[teamRole] ?? teamRole}`;
}

function lastSyncedRow({ lastSyncedAt, isOffline }: AboutInput, now: number): AboutRow {
  const label = 'Last synced';
  const suffix = isOffline ? ' · offline' : '';
  if (lastSyncedAt === null) return { label, value: `Not since the app opened${suffix}` };
  return {
    label,
    value: `${timeAgo(lastSyncedAt, now)}${suffix}`,
    sharedValue: `${new Date(lastSyncedAt).toISOString()}${suffix}`,
  };
}

/** What the About screen shows, and what a user sends support. */
export function aboutSections(input: AboutInput, now: number): AboutSection[] {
  const syncRows: AboutRow[] = [
    lastSyncedRow(input, now),
    { label: 'Waiting to send', value: input.waitingPlays === 0 ? 'Nothing' : countOf(input.waitingPlays, 'play') },
  ];
  if (input.syncProblem) syncRows.push({ label: 'Sync problem', value: input.syncProblem });

  return [
    {
      title: 'App',
      rows: [
        { label: 'Version', value: input.version },
        { label: 'Update', value: input.updateId ?? 'Original build' },
        { label: 'Phone', value: input.phone },
        { label: 'Device ID', value: input.deviceId ?? UNKNOWN },
      ],
    },
    {
      title: 'Account',
      rows: [
        { label: 'Signed in as', value: input.email ?? UNKNOWN },
        { label: 'Team', value: teamLabel(input) },
      ],
    },
    { title: 'Sync', rows: syncRows },
  ];
}

export function aboutText(sections: AboutSection[]): string {
  const lines = sections.flatMap((section) => section.rows.map((row) => `${row.label}: ${row.sharedValue ?? row.value}`));
  return ['InningLink details', ...lines].join('\n');
}

export function supportEmailUrl(details: string): string {
  const body = `What happened?\n\n\n\n---\n${details}`;
  return `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent('InningLink help')}&body=${encodeURIComponent(body)}`;
}

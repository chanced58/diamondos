import { teamAlertProblemSchema, type TeamAlertProblem, type TeamAlertResult } from '@baseball/shared';

/**
 * A saved change redirects, so the page it leads to says when the team wasn't
 * notified (`TeamAlertNotice`, in the app layout). The address carries only the
 * reason's code: the words are ours, whatever a link says.
 */
export const TEAM_ALERT_PARAM = 'team_alert';

/** `path`, asking the page to warn when the change's alert didn't reach the team. */
export function withTeamAlert(path: string, result: TeamAlertResult): string {
  if (!result.teamAlertProblem) return path;
  return `${path}${path.includes('?') ? '&' : '?'}${TEAM_ALERT_PARAM}=${result.teamAlertProblem}`;
}

export function parseTeamAlert(value: string | null): TeamAlertProblem | null {
  const parsed = teamAlertProblemSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

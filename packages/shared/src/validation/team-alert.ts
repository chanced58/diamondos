import { z } from 'zod';

/**
 * Why a change saved with "Notify team" didn't notify it: its plan has no
 * announcements, it has no announcement channel everyone is in, no one else is
 * in that channel, or posting to it failed.
 */
export const teamAlertProblemSchema = z.enum(['plan', 'no_team_channel', 'no_recipients', 'failed']);
export type TeamAlertProblem = z.infer<typeof teamAlertProblemSchema>;

/**
 * The field a saved change's response carries when the team wasn't notified.
 * Absent when it was, when nobody asked, and from older web deploys; a reason
 * this app doesn't know yet reads as absent, since the change itself was saved.
 */
export const teamAlertResultFields = { teamAlertProblem: teamAlertProblemSchema.optional().catch(undefined) };
export interface TeamAlertResult {
  teamAlertProblem?: TeamAlertProblem;
}

/** The part of a saved change's result that says the team wasn't notified; empty when it was. */
export function teamAlertResult(problem: TeamAlertProblem | null | undefined): TeamAlertResult {
  return problem ? { teamAlertProblem: problem } : {};
}

export const TEAM_NOT_NOTIFIED = 'Your team was not notified';

const WARNINGS: Record<TeamAlertProblem, string> = {
  plan: "Your change is saved, but your team's plan doesn't include announcements, so no one was notified.",
  no_team_channel: "Your change is saved, but there's no announcement channel for the whole team to post it in.",
  no_recipients: 'Your change is saved, but no one else is in the announcement channel to be notified.',
  failed: 'Your change is saved, but the announcement could not be posted. Let your team know another way.',
};

export function teamAlertWarning(problem: TeamAlertProblem): string {
  return WARNINGS[problem];
}

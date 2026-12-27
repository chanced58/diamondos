'use client';

import type { JSX } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { teamAlertTitle, teamAlertWarning } from '@baseball/shared';
import { TEAM_ALERT_PARAM, parseTeamAlert } from '@/lib/team-alert-url';

/** After a change saved with "Notify team": says when the team wasn't notified, until dismissed. */
export function TeamAlertNotice(): JSX.Element | null {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const problem = parseTeamAlert(searchParams.get(TEAM_ALERT_PARAM));
  if (!problem) return null;

  function dismiss() {
    const rest = new URLSearchParams(searchParams.toString());
    rest.delete(TEAM_ALERT_PARAM);
    const query = rest.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }

  return (
    <div role="alert" className="m-4 flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
      <p className="flex-1">
        <span className="font-semibold">{teamAlertTitle(problem)}.</span> {teamAlertWarning(problem)}
      </p>
      <button type="button" onClick={dismiss} className="font-medium underline">
        Dismiss
      </button>
    </div>
  );
}

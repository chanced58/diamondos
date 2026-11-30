'use client';

import { useState, type JSX } from 'react';
import { useRouter } from 'next/navigation';
import { discardScheduleDraftAction } from './actions';
import { DANGER, ERROR_TEXT } from './schedule-styles';

/**
 * Discards the open draft from the Schedule page's error state, so a draft
 * whose stored settings no longer load can still be cleared.
 */
export function DiscardDraftButton({ leagueId }: { leagueId: string }): JSX.Element {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function discard(): Promise<void> {
    const question =
      'Discard the open schedule draft? It closes without publishing any games, and it cannot be reopened.';
    if (!confirm(question)) return;
    setPending(true);
    setError(null);
    try {
      const result = await discardScheduleDraftAction({ leagueId });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      router.refresh();
    } catch (thrown) {
      console.error(`[league-schedule] discard failed league=${leagueId}`, thrown);
      setError('Something went wrong. Please try again.');
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="space-y-2">
      <button type="button" onClick={discard} disabled={pending} className={DANGER}>
        {pending ? 'Discarding…' : 'Discard draft'}
      </button>
      {error ? (
        <p role="alert" className={ERROR_TEXT}>
          {error}
        </p>
      ) : null}
    </div>
  );
}

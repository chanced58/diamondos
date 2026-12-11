'use client';
import { useCallback, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { switchWorkspaceAction } from '@/lib/workspace/switch-workspace-action';
import { workspaceDestination, type WorkspaceDestinationTarget } from '@/lib/workspace/workspace-destination';
import type { WorkspaceKind } from '@/lib/workspace/workspace-paths';

export interface WorkspaceSwitch {
  switchTo(target: { kind: WorkspaceKind; id: string }): Promise<void>;
  pending: boolean;
  error: string | null;
}

const REFUSED_MESSAGE = 'Could not switch to that workspace.';
const FAILED_MESSAGE = 'Could not switch. Please try again.';

/**
 * Switches the sidebar's workspace through `switchWorkspaceAction`, then opens
 * the workspace's landing page. A refused or failed switch leaves the page as
 * it was and sets `error`, cleared when another switch starts or the page
 * changes.
 */
export function useWorkspaceSwitch(): WorkspaceSwitch {
  const router = useRouter();
  const pathname = usePathname();
  const [pending, setPending] = useState(false);
  // The error belongs to the page it happened on: once the page changes it is
  // dropped during render (React's state-adjusting pattern, not an effect, so
  // no extra commit), and coming back to that page doesn't bring it back.
  const [failure, setFailure] = useState<{ message: string; pathname: string } | null>(null);
  if (failure && failure.pathname !== pathname) setFailure(null);
  const error = failure && failure.pathname === pathname ? failure.message : null;

  const switchTo = useCallback(
    async ({ kind, id }: { kind: WorkspaceKind; id: string }): Promise<void> => {
      setPending(true);
      setFailure(null);
      try {
        const result = await switchWorkspaceAction({ kind, id });
        const target = result.ok ? destinationTarget(kind, id, result.slug) : null;
        if (!target) {
          console.error('[workspace-switch] switch refused', kind, id);
          setFailure({ message: REFUSED_MESSAGE, pathname });
          return;
        }
        // The query is read at switch time, so the hook doesn't re-render on
        // every query change. (useWorkspacePageSync does use useSearchParams,
        // which needs no Suspense boundary here: the (app) layout reads
        // cookies, so it always renders dynamically.)
        router.push(workspaceDestination(target, pathname, window.location.search));
      } catch (thrown) {
        console.error('[workspace-switch] switch failed', kind, id, thrown);
        setFailure({ message: FAILED_MESSAGE, pathname });
      } finally {
        setPending(false);
      }
    },
    [router, pathname],
  );

  return { switchTo, pending, error };
}

/** Null when an organization switch came back without its slug. */
function destinationTarget(
  kind: WorkspaceKind,
  id: string,
  slug: string | undefined,
): WorkspaceDestinationTarget | null {
  if (kind === 'team') return { kind: 'team' };
  if (kind === 'league') return { kind: 'league', id };
  return slug ? { kind: 'organization', slug } : null;
}

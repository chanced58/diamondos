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
 * it was and sets `error`.
 */
export function useWorkspaceSwitch(): WorkspaceSwitch {
  const router = useRouter();
  const pathname = usePathname();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const switchTo = useCallback(
    async ({ kind, id }: { kind: WorkspaceKind; id: string }): Promise<void> => {
      setPending(true);
      setError(null);
      try {
        const result = await switchWorkspaceAction({ kind, id });
        const target = result.ok ? destinationTarget(kind, id, result.slug) : null;
        if (!target) {
          console.error('[workspace-switch] switch refused', kind, id);
          setError(REFUSED_MESSAGE);
          return;
        }
        // The query is read at switch time (not useSearchParams) so the sidebar
        // never needs a Suspense boundary.
        router.push(workspaceDestination(target, pathname, window.location.search));
      } catch (thrown) {
        console.error('[workspace-switch] switch failed', kind, id, thrown);
        setError(FAILED_MESSAGE);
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

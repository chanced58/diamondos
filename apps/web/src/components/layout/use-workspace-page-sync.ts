'use client';
import { useEffect, useRef } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { workspaceKey, type Workspace, type WorkspaceOptions } from '@/lib/workspace/resolve-workspace';
import { workspaceMatchesPage } from '@/lib/workspace/workspace-page-match';

/**
 * Next keeps the `(app)` layout across client navigations, so the workspace
 * it resolved for the previous page stays on screen after a Link or
 * `router.push` into another context. When the workspace no longer fits the
 * page, refresh once so the layout resolves it again for this page. Once per
 * page: if the layout still falls back to the same workspace, leave it.
 */
export function useWorkspacePageSync(input: {
  workspace: Workspace | null;
  options: WorkspaceOptions;
  automaticOrganizations: Array<{ id: string; slug: string }>;
  isPlatformAdmin: boolean;
  disabled: boolean;
}): void {
  const { workspace, options, automaticOrganizations, isPlatformAdmin, disabled } = input;
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const search = searchParams?.toString() ?? '';
  const leagueId = searchParams?.get('leagueId') ?? null;
  const refreshedFor = useRef<string | null>(null);
  const shownKey = workspace ? workspaceKey(workspace) : null;

  useEffect(() => {
    if (disabled) return;
    if (workspaceMatchesPage(workspace, options, { pathname, leagueId, isPlatformAdmin, automaticOrganizations })) {
      return;
    }
    const pageKey = `${pathname}?${search}`;
    if (refreshedFor.current === pageKey) return;
    refreshedFor.current = pageKey;
    router.refresh();
    // `workspace`, `options` and `automaticOrganizations` are server props,
    // compared by key and page.
  }, [disabled, shownKey, pathname, search, leagueId, isPlatformAdmin, router]);
}

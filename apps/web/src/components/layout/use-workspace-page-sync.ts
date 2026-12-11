'use client';
import { useEffect, useRef } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { workspaceKey, type Workspace, type WorkspaceOptions } from '@/lib/workspace/resolve-workspace';
import { workspaceMatchesPage } from '@/lib/workspace/workspace-page-match';

/**
 * Next keeps the `(app)` layout across client navigations, so the workspace
 * it resolved for the previous page stays on screen after a Link or
 * `router.push` into another context. When the workspace no longer fits the
 * page, refresh so the layout resolves it again for this page. At most once
 * per mismatch: if the layout still falls back to the same workspace on the
 * same page, leave it (no loop). Only the current mismatch is remembered, and
 * it is forgotten once the page fits or the page or workspace changes, so a
 * later visit to the same page is refreshed again.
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
      refreshedFor.current = null;
      return;
    }
    const refreshKey = `${pathname}?${search}|${shownKey ?? 'none'}`;
    if (refreshedFor.current === refreshKey) return;
    refreshedFor.current = refreshKey;
    router.refresh();
    // `workspace`, `options` and `automaticOrganizations` are server props,
    // compared by key and page.
  }, [disabled, shownKey, pathname, search, leagueId, isPlatformAdmin, router]);
}

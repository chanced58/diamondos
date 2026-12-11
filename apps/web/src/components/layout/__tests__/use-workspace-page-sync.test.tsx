/** @jest-environment jsdom */
import { renderHook } from '@testing-library/react';
import type { Workspace, WorkspaceOptions } from '@/lib/workspace/resolve-workspace';
import { useWorkspacePageSync } from '../use-workspace-page-sync';

const mockRefresh = jest.fn();
const mockMatches = jest.fn();
let mockPathname = '/dashboard';

jest.mock('next/navigation', () => ({
  usePathname: () => mockPathname,
  useRouter: () => ({ refresh: mockRefresh }),
  useSearchParams: () => new URLSearchParams(),
}));
jest.mock('@/lib/workspace/workspace-page-match', () => ({
  workspaceMatchesPage: (...args: unknown[]) => mockMatches(...args),
}));

const team: Workspace = { kind: 'team', team: { id: 'T1', name: 'Lions', subtitle: null, logoUrl: null } };
const options: WorkspaceOptions = { teams: [], organizations: [], leagueGroups: [] };

function renderSync(workspace: Workspace) {
  return renderHook(
    ({ shown }: { shown: Workspace }) =>
      useWorkspacePageSync({
        workspace: shown,
        options,
        automaticOrganizations: [],
        isPlatformAdmin: false,
        disabled: false,
      }),
    { initialProps: { shown: workspace } },
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  mockPathname = '/dashboard';
});

describe('useWorkspacePageSync', () => {
  it('should not refresh when the shown workspace fits the page', () => {
    mockMatches.mockReturnValue(true);
    renderSync(team);
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  it('should refresh once, not again, while the same mismatch stays on the same page', () => {
    mockMatches.mockReturnValue(false);
    const { rerender } = renderSync(team);
    rerender({ shown: { ...team } });
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  it('should refresh again when the same page is reached later under the same workspace', () => {
    // Team page with the team menu: fits.
    mockMatches.mockReturnValue(true);
    const { rerender } = renderSync(team);

    // Client navigation to a league page; the team menu stays: refresh.
    mockPathname = '/league/admin';
    mockMatches.mockReturnValue(false);
    rerender({ shown: team });
    expect(mockRefresh).toHaveBeenCalledTimes(1);

    // The refresh resolves the league: fits now.
    mockMatches.mockReturnValue(true);
    rerender({ shown: team });

    // Back to a team page, fits, then the league page again with the team
    // menu still mounted: refreshed again rather than skipped.
    mockPathname = '/dashboard';
    rerender({ shown: team });
    mockPathname = '/league/admin';
    mockMatches.mockReturnValue(false);
    rerender({ shown: team });
    expect(mockRefresh).toHaveBeenCalledTimes(2);
  });

  it('should refresh a page visited again after another mismatched page', () => {
    mockPathname = '/league/admin';
    mockMatches.mockReturnValue(false);
    const { rerender } = renderSync(team);
    mockPathname = '/organization/boise-mens';
    rerender({ shown: team });
    mockPathname = '/league/admin';
    rerender({ shown: team });
    expect(mockRefresh).toHaveBeenCalledTimes(3);
  });
});

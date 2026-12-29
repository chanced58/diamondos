'use client';
import type { CSSProperties, JSX } from 'react';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createBrowserClient } from '@/lib/supabase/client';
import { BrandMark } from '@/components/ui/BrandMark';
import { Icon } from '@/components/ui/icons';
import { useSidebar } from '@/components/providers/SidebarProvider';
import { WorkspaceSelector } from '@/components/layout/WorkspaceSelector';
import { useWorkspaceSwitch } from '@/components/layout/use-workspace-switch';
import { useWorkspacePageSync } from '@/components/layout/use-workspace-page-sync';
import { CertifiedBadge } from '@/components/training/CertifiedBadge';
import type { Workspace, WorkspaceOptions } from '@/lib/workspace/resolve-workspace';
import type { MenuIcon, MenuItem } from '@/lib/workspace/sidebar-menu';

interface SidebarProps {
  /** The active team's name: the Next up card, and the brand when there is no workspace. */
  teamName?: string;
  /** The active team, for the admin panel's Back to Team link. */
  teamId?: string;
  primaryColor?: string;
  secondaryColor?: string;
  isPlatformAdmin?: boolean;
  /** The workspace the sidebar shows (`resolveWorkspace`); null when the user holds none. */
  workspace: Workspace | null;
  /** Every workspace the user can switch to (`buildWorkspaceOptions`). */
  workspaceOptions: WorkspaceOptions;
  /** The shown workspace's menu and the items below it (`buildSidebarMenu`). */
  menu: { context: MenuItem[]; always: MenuItem[] };
  /** The automatic organizations the user admins, whose pages show their league's workspace. */
  automaticOrganizations?: Array<{ id: string; slug: string }>;
  userInitials?: string;
  userName?: string;
  userRole?: string;
  isCertified?: boolean;
}

const MENU_ICONS: Record<MenuIcon, (props?: { style?: CSSProperties }) => JSX.Element> = {
  dash: Icon.dash,
  sched: Icon.sched,
  prac: Icon.prac,
  stats: Icon.stats,
  msg: Icon.msg,
  admin: Icon.admin,
  team: Icon.team,
  plus: Icon.plus,
  gear: Icon.gear,
};

type LinkItem = Extract<MenuItem, { type: 'link' }>;

const ADMIN_PANEL_MENU: MenuItem[] = [
  { type: 'link', href: '/admin', label: 'Overview', icon: 'dash' },
  { type: 'link', href: '/admin/organizations', label: 'Organizations', icon: 'admin' },
  { type: 'link', href: '/admin/independent-teams', label: 'Independent teams', icon: 'team' },
  { type: 'link', href: '/admin/users', label: 'All Users', icon: 'team' },
  { type: 'link', href: '/admin/players', label: 'Player Pro', icon: 'team' },
  { type: 'link', href: '/admin/imports', label: 'Import Data', icon: 'plus' },
  { type: 'link', href: '/admin/billing', label: 'Billing', icon: 'stats' },
  { type: 'link', href: '/admin/errors', label: 'Errors', icon: 'gear' },
  { type: 'link', href: '/admin/branding', label: 'Site Branding', icon: 'gear' },
];

const DIVIDER_STYLE: CSSProperties = { height: 1, background: 'rgba(255,255,255,.08)', margin: '10px 4px' };

/** A link's path, without its query string or hash. */
function hrefPath(href: string): string {
  return href.split(/[?#]/)[0];
}

/**
 * The single most specific link matching the pathname, so nested routes
 * (e.g. /league/admin/players under /league/admin) highlight one entry. Links
 * are compared without their query string. Null when nothing matches.
 */
function activeLinkHref(items: MenuItem[], pathname: string): string | null {
  return (
    items
      .filter((item): item is LinkItem => item.type === 'link')
      .filter((item) => {
        const path = hrefPath(item.href);
        return path === '/admin' ? pathname === '/admin' : pathname === path || pathname.startsWith(`${path}/`);
      })
      .sort((a, b) => hrefPath(b.href).length - hrefPath(a.href).length)[0]?.href ?? null
  );
}

function MenuLink({ item, active }: { item: LinkItem; active: boolean }): JSX.Element {
  const ItemIcon = MENU_ICONS[item.icon];
  return (
    <Link
      href={item.href}
      className={`sb-item ${item.nested ? 'nested ' : ''}${active ? 'active' : ''}`}
      style={{ textDecoration: 'none' }}
      title={item.label}
      aria-label={item.label}
      target={item.external ? '_blank' : undefined}
      rel={item.external ? 'noopener noreferrer' : undefined}
    >
      <span className="ico"><ItemIcon /></span>
      <span>{item.label}</span>
      {item.badge != null && (
        <span className="badge-count" style={{ background: 'rgb(var(--dos-bg-red-600))', color: 'white' }}>
          {item.badge}
        </span>
      )}
    </Link>
  );
}

export function Sidebar({
  teamName,
  teamId,
  primaryColor,
  secondaryColor,
  isPlatformAdmin,
  workspace,
  workspaceOptions,
  menu,
  automaticOrganizations = [],
  userInitials,
  userName = 'Coach',
  userRole,
  isCertified = false,
}: SidebarProps): JSX.Element | null {
  const pathname = usePathname();
  const router = useRouter();
  const { collapsed, toggle } = useSidebar();
  const { switchTo, pending: switching, error: switchError } = useWorkspaceSwitch();

  const isAdminPanel = isPlatformAdmin && pathname.startsWith('/admin');
  useWorkspacePageSync({
    workspace,
    options: workspaceOptions,
    automaticOrganizations,
    isPlatformAdmin: isPlatformAdmin === true,
    disabled: isAdminPanel === true,
  });
  const inTeamWorkspace = workspace?.kind === 'team';
  // A user with no workspace at all keeps today's team sidebar, card included.
  const showNextUp = !isAdminPanel && (workspace === null || inTeamWorkspace);

  const items: MenuItem[] = isAdminPanel ? ADMIN_PANEL_MENU : [...menu.context, ...menu.always];
  const activeHref = activeLinkHref(items, pathname);

  async function handleSignOut(): Promise<void> {
    const supabase = createBrowserClient();
    await supabase.auth.signOut();
    router.push('/login');
    router.refresh();
  }

  function renderItem(item: MenuItem, index: number): JSX.Element | null {
    if (item.type === 'link') {
      return <MenuLink key={`${item.href}:${item.label}`} item={item} active={item.href === activeHref} />;
    }
    if (item.type === 'divider') {
      return <div key={`divider:${index}`} style={DIVIDER_STYLE} />;
    }
    if (item.type === 'heading') {
      if (collapsed) return null;
      return (
        <div
          key={`heading:${index}:${item.label}`}
          className="px-3 pb-1 pt-3 text-[10px] font-bold uppercase tracking-wider"
          style={{ opacity: 0.55 }}
        >
          {item.label}
        </div>
      );
    }
    const ItemIcon = MENU_ICONS[item.icon];
    return (
      <button
        key={item.key}
        type="button"
        onClick={() => void switchTo(item.target)}
        disabled={switching}
        aria-busy={switching || undefined}
        className="sb-item w-full border-0 bg-transparent text-left"
        style={{ cursor: switching ? 'progress' : 'pointer' }}
        title={item.label}
        aria-label={item.label}
      >
        <span className="ico"><ItemIcon /></span>
        <span>{item.label}</span>
      </button>
    );
  }

  // Tenant branding override: when a team sets a custom primaryColor, expose it
  // as --team-sidebar-*. globals.css only consumes these under
  // [data-theme="light"] .sidebar, so Dark and Dugout keep their own palette.
  // Only the team workspace wears the team's colors.
  const brandingStyle = !isAdminPanel && inTeamWorkspace && primaryColor
    ? { '--team-sidebar-bg': primaryColor, '--team-sidebar-active': secondaryColor ?? primaryColor } as CSSProperties
    : undefined;

  return (
    <aside className="sidebar" style={brandingStyle}>
      <div className="sb-brand">
        {isAdminPanel ? (
          <>
            <BrandMark />
            <div className="sb-brand-text" style={{ minWidth: 0 }}>
              <div className="sb-team">Platform Admin</div>
              <div className="sb-team-sub">System Administration</div>
            </div>
          </>
        ) : (
          <WorkspaceSelector
            workspace={workspace}
            options={workspaceOptions}
            collapsed={collapsed}
            fallbackName={teamName ?? 'InningLink'}
          />
        )}
        <button
          type="button"
          onClick={toggle}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-expanded={!collapsed}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className="sb-collapse"
        >
          <Icon.chev style={{ transform: collapsed ? 'rotate(0deg)' : 'rotate(180deg)' }} />
        </button>
      </div>

      {showNextUp && (
        <Link
          href="/games/live"
          className="sb-next"
          style={{ textDecoration: 'none', color: 'inherit', display: 'block' }}
        >
          <span className="live">
            <span className="pulse" />
            Next up
          </span>
          <div className="matchup">{teamName ? `${teamName} · Upcoming` : 'No game scheduled'}</div>
          <div className="inning">See schedule for details</div>
        </Link>
      )}

      <nav className="sb-nav" style={{ marginTop: 14 }}>
        {isAdminPanel ? (
          <>
            {ADMIN_PANEL_MENU.map(renderItem)}
            {teamId && (
              <>
                <div style={DIVIDER_STYLE} />
                <Link href="/dashboard" className="sb-item" style={{ textDecoration: 'none' }} title="Back to Team" aria-label="Back to Team">
                  <span className="ico"><Icon.chev style={{ transform: 'rotate(180deg)' }} /></span>
                  <span>Back to Team</span>
                </Link>
              </>
            )}
          </>
        ) : (
          <>
            {menu.context.map(renderItem)}
            {switchError && (
              <p role="alert" className={collapsed ? 'sr-only' : 'px-3 pt-1 text-xs text-red-300'}>
                {switchError}
              </p>
            )}
            {menu.always.length > 0 && <div style={DIVIDER_STYLE} />}
            {menu.always.map(renderItem)}
          </>
        )}
      </nav>

      <div className="sb-foot">
        <div className="avatar">{userInitials ?? userName.slice(0, 1).toUpperCase()}</div>
        <div className="sb-foot-text" style={{ flex: 1, minWidth: 0 }}>
          <div className="name">{userName}</div>
          <div className="role" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span>{userRole ?? (isPlatformAdmin ? 'Admin' : '')}</span>
            {isCertified && <CertifiedBadge size="sm" showLabel={false} />}
          </div>
        </div>
        <button
          onClick={handleSignOut}
          title="Sign out"
          className="btn btn-sm"
          style={{ padding: '4px 8px', border: 'none', color: 'rgba(255,255,255,.55)', background: 'none' }}
        >
          <Icon.signout />
        </button>
      </div>
    </aside>
  );
}

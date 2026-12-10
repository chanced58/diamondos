'use client';
import type { JSX, ReactNode } from 'react';

import Image from 'next/image';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createBrowserClient } from '@/lib/supabase/client';
import { SubscriptionTier, hasFeature, Feature } from '@baseball/shared';
import { BrandMark } from '@/components/ui/BrandMark';
import { Icon } from '@/components/ui/icons';
import { useSidebar } from '@/components/providers/SidebarProvider';
import { LeagueSwitcher, type LeagueOption } from '@/components/layout/LeagueSwitcher';
import { canShowLeagueNav } from '@/lib/league-tier';
import { CertifiedBadge } from '@/components/training/CertifiedBadge';

interface SidebarProps {
  teamName?: string;
  teamOrg?: string;
  teamId?: string;
  logoUrl?: string;
  primaryColor?: string;
  secondaryColor?: string;
  isPlatformAdmin?: boolean;
  leagueId?: string;
  leagueName?: string;
  leagueSlug?: string;
  subscriptionTier?: SubscriptionTier;
  /** The active team's effective features (arrays, so they cross the server/client boundary). */
  teamFeatures?: Feature[];
  /** The shown league's effective features. */
  leagueFeatures?: Feature[];
  leagueOptions?: LeagueOption[];
  organizations?: Array<{ name: string; slug: string }>;
  hasPlayerProfile?: boolean;
  /** Linked children whose recruiting page the user may edit (`listEditableChildProfiles`). */
  childProfiles?: Array<{ userId: string; firstName: string }>;
  isLeagueAdmin?: boolean;
  /** The league schedules its own games (`leagues.schedules_games`). */
  leagueSchedulesGames?: boolean;
  userInitials?: string;
  userName?: string;
  userRole?: string;
  showTraining?: boolean;
  isCertified?: boolean;
}

type NavItem = {
  href: string;
  label: string;
  icon: ReactNode;
  badge?: string | number;
  external?: boolean;
};

export function Sidebar({
  teamName,
  teamOrg,
  teamId,
  logoUrl,
  primaryColor,
  secondaryColor,
  isPlatformAdmin,
  leagueId,
  leagueName,
  leagueSlug,
  subscriptionTier,
  teamFeatures,
  leagueFeatures,
  leagueOptions = [],
  organizations = [],
  hasPlayerProfile,
  childProfiles = [],
  isLeagueAdmin,
  leagueSchedulesGames = false,
  userInitials,
  userName = 'Coach',
  userRole,
  showTraining = false,
  isCertified = false,
}: SidebarProps): JSX.Element | null {
  const pathname = usePathname();
  const router = useRouter();
  const { collapsed, toggle } = useSidebar();

  const isAdminPanel = isPlatformAdmin && pathname.startsWith('/admin');

  const canPractices = hasFeature(subscriptionTier ?? SubscriptionTier.FREE, Feature.PRACTICE_PLANNING);
  const canLeague = canShowLeagueNav(
    teamFeatures ? new Set(teamFeatures) : undefined,
    leagueFeatures ? new Set(leagueFeatures) : undefined,
  );

  const teamNavItems: NavItem[] = [
    { href: '/dashboard', label: 'Dashboard', icon: <Icon.dash /> },
    { href: '/games',     label: 'Schedule',  icon: <Icon.sched /> },
    ...(canPractices ? [{ href: '/practices', label: 'Practices', icon: <Icon.prac /> }] : []),
    { href: '/compliance', label: 'Stats', icon: <Icon.stats /> },
    ...(showTraining
      ? [{
          href: '/training',
          label: 'Training',
          icon: <Icon.dash />,
          ...(isCertified ? {} : { badge: '!' }),
        } as NavItem]
      : []),
    { href: '/messages',   label: 'Messages', icon: <Icon.msg /> },
    { href: '/tournaments', label: 'Tournaments', icon: <Icon.admin /> },
    {
      href: teamId ? `/teams/${teamId}/admin` : '/teams',
      label: 'Roster',
      icon: <Icon.team />,
    },
    // /league is the team's league page; it sends a user with no team away.
    ...(leagueId && canLeague && teamId
      ? [{ href: '/league', label: leagueName ?? 'League', icon: <Icon.admin /> }]
      : []),
    ...(leagueId && canLeague && leagueSlug
      ? [{ href: `/l/${leagueSlug}`, label: 'League Home', icon: <Icon.stats />, external: true }]
      : []),
    ...(leagueId && canLeague && isLeagueAdmin
      ? [
          { href: '/league/admin', label: 'League Admin', icon: <Icon.admin /> },
          { href: '/league/admin/players', label: 'League Players', icon: <Icon.team /> },
          ...(leagueSchedulesGames
            ? [
                { href: '/league/admin/games', label: 'League Games', icon: <Icon.admin /> },
                { href: '/league/admin/fields', label: 'Fields', icon: <Icon.admin /> },
                { href: '/league/admin/schedule', label: 'Schedule Builder', icon: <Icon.admin /> },
              ]
            : []),
          { href: '/league/admin/import', label: 'Import Data', icon: <Icon.plus /> },
        ]
      : []),
    ...organizations.map((org) => ({
          href: `/organization/${org.slug}`,
          label: organizations.length > 1 ? `Organization: ${org.name}` : 'Organization',
          icon: <Icon.admin />,
        })),
    ...(hasPlayerProfile
      ? [{ href: '/players/me', label: 'My Profile', icon: <Icon.team /> }]
      : []),
    ...childProfiles.map((child) => ({
      href: `/players/profile/${child.userId}`,
      label: `Recruiting: ${child.firstName}`,
      icon: <Icon.team />,
    })),
    ...(!isPlatformAdmin ? [{ href: '/admin', label: 'Admin', icon: <Icon.gear /> }] : []),
  ];

  const adminNavItems: NavItem[] = [
    { href: '/admin',                   label: 'Overview',          icon: <Icon.dash /> },
    { href: '/admin/organizations',     label: 'Organizations',     icon: <Icon.admin /> },
    { href: '/admin/independent-teams', label: 'Independent teams', icon: <Icon.team /> },
    { href: '/admin/users',             label: 'All Users',         icon: <Icon.team /> },
    { href: '/admin/players',           label: 'Player Pro',        icon: <Icon.team /> },
    { href: '/admin/imports',           label: 'Import Data',       icon: <Icon.plus /> },
    { href: '/admin/billing',           label: 'Billing',           icon: <Icon.stats /> },
    { href: '/admin/errors',            label: 'Errors',            icon: <Icon.gear /> },
    { href: '/admin/branding',          label: 'Site Branding',     icon: <Icon.gear /> },
  ];

  const navItems = isAdminPanel ? adminNavItems : teamNavItems;

  async function handleSignOut(): Promise<void> {
    const supabase = createBrowserClient();
    await supabase.auth.signOut();
    router.push('/login');
    router.refresh();
  }

  // Tenant branding override: when a team sets a custom primaryColor, expose it
  // as --team-sidebar-*. globals.css only consumes these under
  // [data-theme="light"] .sidebar, so Dark and Dugout keep their own palette.
  const brandingStyle = !isAdminPanel && primaryColor
    ? { '--team-sidebar-bg': primaryColor, '--team-sidebar-active': secondaryColor ?? primaryColor } as React.CSSProperties
    : undefined;

  return (
    <aside className="sidebar" style={brandingStyle}>
      <div className="sb-brand">
        {isAdminPanel ? (
          <BrandMark />
        ) : logoUrl ? (
          <div
            className="sb-logo"
            style={{ padding: 0, background: 'transparent', boxShadow: 'none' }}
          >
            <Image
              src={logoUrl}
              alt="Team logo"
              width={34}
              height={34}
              className="rounded-[10px] object-contain"
              unoptimized
            />
          </div>
        ) : (
          <BrandMark />
        )}
        <div className="sb-brand-text" style={{ minWidth: 0 }}>
          <div className="sb-team">
            {isAdminPanel ? 'Platform Admin' : (teamName ?? 'DiamondOS')}
          </div>
          <div className="sb-team-sub">
            {isAdminPanel ? 'System Administration' : (teamOrg ?? 'Coach dashboard')}
          </div>
        </div>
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

      {!isAdminPanel && (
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

      {/* Reachable for anyone with 2+ seats, whatever the picked league's plan,
          so switching to a free or not-yet-set-up league never strands them. */}
      {!isAdminPanel && leagueOptions.length > 1 && (
        <div style={{ marginTop: 14 }}>
          <LeagueSwitcher options={leagueOptions} currentLeagueId={leagueId} />
        </div>
      )}

      <nav className="sb-nav" style={{ marginTop: 14 }}>
        {(() => {
          // Pick the single most-specific nav item that matches the current
          // pathname so nested routes (e.g. /league/admin/players under
          // /league/admin) only highlight one entry. `null` when nothing
          // matches.
          const activeHref =
            [...navItems]
              .filter((n) =>
                n.href === '/admin' ? pathname === '/admin' : pathname === n.href || pathname.startsWith(n.href + '/'),
              )
              .sort((a, b) => b.href.length - a.href.length)[0]?.href ?? null;
          return navItems.map((item) => {
          const isActive = item.href === activeHref;
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`sb-item ${isActive ? 'active' : ''}`}
              style={{ textDecoration: 'none' }}
              title={item.label}
              aria-label={item.label}
              target={item.external ? '_blank' : undefined}
              rel={item.external ? 'noopener noreferrer' : undefined}
            >
              <span className="ico">{item.icon}</span>
              <span>{item.label}</span>
              {item.badge != null &&
                (typeof item.badge === 'number' ? (
                  <span className="badge-count">{item.badge}</span>
                ) : (
                  <span
                    className="badge-count"
                    style={{ background: 'rgb(var(--dos-bg-red-600))', color: 'white' }}
                  >
                    {item.badge}
                  </span>
                ))}
            </Link>
          );
        });
        })()}

        {isAdminPanel && teamId && (
          <>
            <div style={{ height: 1, background: 'rgba(255,255,255,.08)', margin: '10px 4px' }} />
            <Link href="/dashboard" className="sb-item" style={{ textDecoration: 'none' }} title="Back to Team" aria-label="Back to Team">
              <span className="ico"><Icon.chev style={{ transform: 'rotate(180deg)' }} /></span>
              <span>Back to Team</span>
            </Link>
          </>
        )}

        {!isAdminPanel && isPlatformAdmin && (
          <>
            <div style={{ height: 1, background: 'rgba(255,255,255,.08)', margin: '10px 4px' }} />
            <Link href="/admin" className="sb-item" style={{ textDecoration: 'none' }} title="Platform Admin" aria-label="Platform Admin">
              <span className="ico"><Icon.gear /></span>
              <span>Platform Admin</span>
            </Link>
          </>
        )}

        {!isAdminPanel && (
          <Link href="/settings/appearance" className="sb-item" style={{ textDecoration: 'none' }} title="Appearance" aria-label="Appearance">
            <span className="ico"><Icon.gear /></span>
            <span>Appearance</span>
          </Link>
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

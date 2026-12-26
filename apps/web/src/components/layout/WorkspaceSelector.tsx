'use client';
import type { CSSProperties, JSX, KeyboardEvent } from 'react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import Image from 'next/image';
import { BrandMark } from '@/components/ui/BrandMark';
import { TeamInitials } from '@/components/ui/TeamInitials';
import { Icon } from '@/components/ui/icons';
import {
  workspaceCount,
  workspaceKey,
  type Workspace,
  type WorkspaceOptions,
} from '@/lib/workspace/resolve-workspace';
import type { WorkspaceKind } from '@/lib/workspace/workspace-paths';
import { useWorkspaceSwitch } from './use-workspace-switch';

export interface WorkspaceSelectorProps {
  /** The workspace the sidebar shows; null when the user holds none. */
  workspace: Workspace | null;
  options: WorkspaceOptions;
  collapsed: boolean;
  /** Name shown when there is no workspace. */
  fallbackName: string;
}

interface Display {
  name: string;
  sub: string;
  logoUrl: string | null;
  logoAlt: string;
  /** A team with no logo shows its initials; anything else the brand mark. */
  teamName?: string;
}

interface Choice {
  key: string;
  kind: WorkspaceKind;
  id: string;
  name: string;
}

interface ChoiceGroup {
  label: string;
  /** The group's accessible name; a league group's names its section too. */
  ariaLabel: string;
  choices: Choice[];
}

interface MenuSection {
  heading: string;
  groups: ChoiceGroup[];
}

const NO_WORKSPACE_SUB = 'Coach dashboard';

/** `hasChoice` false: a sole team keeps today's brand block, sub-line included. */
function displayFor(workspace: Workspace | null, fallbackName: string, hasChoice: boolean): Display {
  if (!workspace) return { name: fallbackName, sub: NO_WORKSPACE_SUB, logoUrl: null, logoAlt: '' };
  switch (workspace.kind) {
    case 'team':
      return {
        name: workspace.team.name,
        sub: workspace.team.subtitle || (hasChoice ? 'Team' : NO_WORKSPACE_SUB),
        logoUrl: workspace.team.logoUrl,
        logoAlt: 'Team logo',
        teamName: workspace.team.name,
      };
    case 'league': {
      const organizationName = workspace.league.organization_name;
      return {
        name: workspace.league.name,
        sub: organizationName ? `League · ${organizationName}` : 'League',
        logoUrl: workspace.league.logo_url,
        logoAlt: 'League logo',
      };
    }
    case 'organization':
      return {
        name: workspace.organization.name,
        sub: 'Organization',
        logoUrl: workspace.organization.logoUrl,
        logoAlt: 'Organization logo',
      };
  }
}

/** Teams, Organizations, then Leagues by group label; empty sections left out. */
function menuSections(options: WorkspaceOptions): MenuSection[] {
  const sections: MenuSection[] = [];
  if (options.teams.length > 0) {
    sections.push({
      heading: 'Teams',
      groups: [
        {
          label: 'Teams',
          ariaLabel: 'Teams',
          choices: options.teams.map((team) => ({ key: `team:${team.id}`, kind: 'team', id: team.id, name: team.name })),
        },
      ],
    });
  }
  if (options.organizations.length > 0) {
    sections.push({
      heading: 'Organizations',
      groups: [
        {
          label: 'Organizations',
          ariaLabel: 'Organizations',
          choices: options.organizations.map((org) => ({
            key: `organization:${org.id}`,
            kind: 'organization',
            id: org.id,
            name: org.name,
          })),
        },
      ],
    });
  }
  const leagueGroups = options.leagueGroups.filter((group) => group.leagues.length > 0);
  if (leagueGroups.length > 0) {
    sections.push({
      heading: 'Leagues',
      groups: leagueGroups.map((group) => ({
        label: group.label,
        ariaLabel: `Leagues · ${group.label}`,
        choices: group.leagues.map((league) => ({
          key: `league:${league.id}`,
          kind: 'league',
          id: league.id,
          name: league.name,
        })),
      })),
    });
  }
  return sections;
}

/**
 * An uploaded logo sits on `.logo-chip` (white in Dark and Dugout, nothing in
 * Light), carried by the image itself: the wrapper only drops `.sb-logo`'s
 * gradient, so Light stays as it was.
 */
function WorkspaceLogo({ display }: { display: Display }): JSX.Element {
  const { logoUrl: url, logoAlt: alt, teamName } = display;
  if (!url && teamName) return <TeamInitials name={teamName} className="h-[34px] w-[34px] rounded-[10px] text-sm" />;
  if (!url) return <BrandMark />;
  return (
    <div className="sb-logo" style={{ padding: 0, background: 'transparent', boxShadow: 'none' }}>
      <Image
        src={url}
        alt={alt}
        width={34}
        height={34}
        className="logo-chip rounded-[10px] object-contain"
        unoptimized
      />
    </div>
  );
}

function BrandText({ display }: { display: Display }): JSX.Element {
  return (
    <div className="sb-brand-text" style={{ minWidth: 0 }}>
      <div className="sb-team">{display.name}</div>
      <div className="sb-team-sub">{display.sub}</div>
    </div>
  );
}

const MENU_WIDTH = 260;
const MENU_GAP = 6;

const headingStyle: CSSProperties = { opacity: 0.55 };

/**
 * The sidebar's brand block. With two or more workspaces it is a menu button
 * that switches between the user's teams, organizations and leagues; with
 * fewer it renders the plain brand block.
 */
export function WorkspaceSelector({
  workspace,
  options,
  collapsed,
  fallbackName,
}: WorkspaceSelectorProps): JSX.Element {
  const { switchTo, pending, error } = useWorkspaceSwitch();
  const [open, setOpen] = useState(false);
  const [menuStyle, setMenuStyle] = useState<CSSProperties>({});
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const focusOnOpenRef = useRef(0);
  const menuId = useId();
  const currentKey = workspace ? workspaceKey(workspace) : null;
  const hasChoice = workspaceCount(options) >= 2;
  const display = displayFor(workspace, fallbackName, hasChoice);

  const close = useCallback((returnFocus: boolean): void => {
    setOpen(false);
    if (returnFocus) buttonRef.current?.focus();
  }, []);

  useEffect(() => {
    if (open) itemRefs.current[focusOnOpenRef.current]?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: MouseEvent): void {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    }
    function onResize(): void {
      setOpen(false);
    }
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('resize', onResize);
    };
  }, [open]);

  if (!hasChoice) {
    return (
      <>
        <WorkspaceLogo display={display} />
        {!collapsed && <BrandText display={display} />}
      </>
    );
  }

  const sections = menuSections(options);
  const choices = sections.flatMap((section) => section.groups.flatMap((group) => group.choices));

  function focusItem(index: number): void {
    const count = choices.length;
    if (count === 0) return;
    itemRefs.current[((index % count) + count) % count]?.focus();
  }

  function openMenu(focusIndex: number): void {
    const rect = buttonRef.current?.getBoundingClientRect();
    const top = (rect?.bottom ?? 0) + MENU_GAP;
    setMenuStyle({
      position: 'fixed',
      top,
      left: rect?.left ?? 0,
      width: MENU_WIDTH,
      maxHeight: `calc(100vh - ${top + 16}px)`,
    });
    // Focused by the effect once the items have rendered.
    focusOnOpenRef.current = focusIndex;
    setOpen(true);
  }

  function choose(choice: Choice): void {
    close(true);
    if (pending || choice.key === currentKey) return;
    void switchTo({ kind: choice.kind, id: choice.id });
  }

  function onButtonKeyDown(event: KeyboardEvent<HTMLButtonElement>): void {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      openMenu(event.key === 'ArrowDown' ? 0 : choices.length - 1);
    } else if (event.key === 'Escape' && open) {
      event.preventDefault();
      close(true);
    }
  }

  function onItemKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number, choice: Choice): void {
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        focusItem(index + 1);
        return;
      case 'ArrowUp':
        event.preventDefault();
        focusItem(index - 1);
        return;
      case 'Home':
        event.preventDefault();
        focusItem(0);
        return;
      case 'End':
        event.preventDefault();
        focusItem(choices.length - 1);
        return;
      case 'Escape':
        event.preventDefault();
        close(true);
        return;
      case 'Tab':
        close(false);
        return;
      case 'Enter':
      case ' ':
        event.preventDefault();
        choose(choice);
        return;
    }
  }

  let itemIndex = 0;
  itemRefs.current = [];

  return (
    <div ref={rootRef} className="min-w-0 flex-1">
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-busy={pending || undefined}
        aria-label={collapsed ? `Switch workspace (current: ${display.name})` : undefined}
        title={collapsed ? (error ?? display.name) : undefined}
        onClick={() => (open ? close(false) : openMenu(0))}
        onKeyDown={onButtonKeyDown}
        className="flex w-full min-w-0 items-center gap-[10px] rounded-[10px] border-0 bg-transparent p-0 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
        style={{ color: 'inherit', cursor: pending ? 'progress' : 'pointer' }}
      >
        <WorkspaceLogo display={display} />
        {!collapsed && (
          <>
            <BrandText display={display} />
            <Icon.chev
              style={{ marginLeft: 'auto', flexShrink: 0, opacity: 0.55, transform: 'rotate(90deg)' }}
            />
          </>
        )}
      </button>
      {/* The collapsed 64px rail has no room for it: the button's title carries it there. */}
      {error && (
        <p role="alert" className={collapsed ? 'sr-only' : 'mt-1 text-xs text-red-300'}>
          {error}
        </p>
      )}
      {open && (
        <div
          id={menuId}
          role="menu"
          aria-label="Switch workspace"
          className="z-50 overflow-y-auto rounded-xl p-1.5"
          style={{
            ...menuStyle,
            background: 'var(--app-sidebar-bg)',
            color: 'var(--app-sidebar-fg)',
            border: '1px solid rgba(255,255,255,.12)',
            boxShadow: '0 12px 32px rgba(0,0,0,.35)',
          }}
        >
          {sections.map((section) => (
            <div key={section.heading} className="py-1">
              <div aria-hidden="true" className="px-3 pb-1 pt-1 text-[10px] font-bold uppercase tracking-wider" style={headingStyle}>
                {section.heading}
              </div>
              {section.groups.map((group) => (
                <div key={group.label} role="group" aria-label={group.ariaLabel}>
                  {section.groups.length > 1 || group.label !== section.heading ? (
                    <div aria-hidden="true" className="px-3 pb-0.5 pt-1 text-[11px] font-semibold" style={headingStyle}>
                      {group.label}
                    </div>
                  ) : null}
                  {group.choices.map((choice) => {
                    const index = itemIndex++;
                    const checked = choice.key === currentKey;
                    return (
                      <button
                        key={choice.key}
                        ref={(element) => {
                          itemRefs.current[index] = element;
                        }}
                        type="button"
                        role="menuitemradio"
                        aria-checked={checked}
                        tabIndex={-1}
                        onClick={() => choose(choice)}
                        onKeyDown={(event) => onItemKeyDown(event, index, choice)}
                        className={`sb-menu-item w-full border-0 bg-transparent text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500${checked ? ' active' : ''}`}
                        style={{ padding: '8px 10px' }}
                      >
                        <span className="min-w-0 truncate">{choice.name}</span>
                        {checked && (
                          <span aria-hidden="true" className="ml-auto">
                            ✓
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

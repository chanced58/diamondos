'use client';

import type { FocusEvent, JSX, KeyboardEvent } from 'react';
import { useEffect, useId, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { THEME_PREFERENCES, type ResolvedTheme, type ThemePreference } from '@baseball/shared';
import { useAppearance } from '@/components/providers/ThemeProvider';
import { Icon } from '@/components/ui/icons';
import { isAppPath } from '@/lib/app-paths';

const LABELS: Record<ThemePreference, string> = {
  system: 'System',
  light: 'Light',
  dark: 'Dark',
  dugout: 'Dugout',
};

const ICON_FOR: Record<ResolvedTheme, 'sun' | 'moon' | 'ball'> = {
  light: 'sun',
  dark: 'moon',
  dugout: 'ball',
};

/**
 * Floating theme picker for every page outside the signed-in app (the app has
 * Settings → Appearance). Rendered once by the root layout.
 *
 * The in-flow spacer renders on the server too, so the end of every public page
 * can always be scrolled clear of the fixed button. The button itself waits for
 * mount, so the server HTML never carries a guessed icon.
 */
export function PublicThemeToggle(): JSX.Element | null {
  const pathname = usePathname() ?? '';
  const { themePreference, appliedTheme, setThemePreference } = useAppearance();
  const [mounted, setMounted] = useState(false);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const menuId = useId();

  useEffect(() => setMounted(true), []);

  // The toggle lives in the root layout, so it outlives navigation: never carry an
  // open menu onto the next page.
  useEffect(() => setOpen(false), [pathname]);

  useEffect(() => {
    if (!open) return undefined;
    // pointerdown, not mousedown: iOS sends no mouse events for a tap on text or
    // an empty background.
    const onPointerDown = (event: PointerEvent): void => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  useEffect(() => {
    if (open) itemRefs.current[0]?.focus();
  }, [open]);

  if (isAppPath(pathname)) return null;

  function close(returnFocus: boolean): void {
    setOpen(false);
    if (returnFocus) buttonRef.current?.focus();
  }

  function choose(preference: ThemePreference): void {
    setThemePreference(preference);
    close(true);
  }

  function onRootKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key !== 'Escape' || !open) return;
    event.preventDefault();
    close(true);
  }

  function onRootBlur(event: FocusEvent<HTMLDivElement>): void {
    const next = event.relatedTarget as Node | null;
    // No next target means focus fell to the page (Safari does this when a menu
    // item is clicked); pointerdown handles real outside clicks.
    if (!next || rootRef.current?.contains(next)) return;
    setOpen(false);
  }

  function onMenuKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key === 'Tab') {
      // Close and hand focus to the button without cancelling the key: the
      // browser's Tab runs after keydown from the focused element, so focus
      // continues past the button (Shift+Tab, before it) in the page's order.
      close(true);
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const items = itemRefs.current;
    const current = items.findIndex((item) => item === document.activeElement);
    const step = event.key === 'ArrowDown' ? 1 : -1;
    const next = (current + step + items.length) % items.length;
    items[next]?.focus();
  }

  const iconName = ICON_FOR[appliedTheme];
  const ThemeIcon = Icon[iconName];

  return (
    <>
      <div aria-hidden className="h-20 print:hidden" data-testid="theme-toggle-spacer" />
      {mounted && (
        <div
          ref={rootRef}
          onKeyDown={onRootKeyDown}
          onBlur={onRootBlur}
          className="fixed z-40 print:hidden"
          style={{
            bottom: 'calc(16px + env(safe-area-inset-bottom))',
            right: 'calc(16px + env(safe-area-inset-right))',
          }}
        >
          {open && (
            <div
              id={menuId}
              role="menu"
              aria-label="Theme"
              onKeyDown={onMenuKeyDown}
              className="absolute bottom-full right-0 mb-2 w-36 rounded-lg border border-app-border bg-app-surface p-1 shadow-lg"
            >
              {THEME_PREFERENCES.map((preference, index) => (
                <button
                  key={preference}
                  ref={(el) => {
                    itemRefs.current[index] = el;
                  }}
                  type="button"
                  role="menuitemradio"
                  tabIndex={-1}
                  aria-checked={preference === themePreference}
                  onClick={() => choose(preference)}
                  className="flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-sm text-app-fg hover:bg-app-bg focus:bg-app-bg focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500"
                >
                  {LABELS[preference]}
                  {preference === themePreference ? <span aria-hidden>✓</span> : null}
                </button>
              ))}
            </div>
          )}
          <button
            ref={buttonRef}
            type="button"
            aria-label="Theme"
            aria-haspopup="menu"
            aria-expanded={open}
            aria-controls={open ? menuId : undefined}
            data-icon={iconName}
            onClick={() => setOpen((wasOpen) => !wasOpen)}
            className="flex h-11 w-11 items-center justify-center rounded-full border border-app-border bg-app-surface text-app-fg shadow-md hover:bg-app-bg focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
          >
            <ThemeIcon width={20} height={20} />
          </button>
        </div>
      )}
    </>
  );
}

/** @jest-environment jsdom */
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { ThemeProvider } from '@/components/providers/ThemeProvider';
import { PublicThemeToggle } from '../PublicThemeToggle';

let mockPathname = '/l/x';
jest.mock('next/navigation', () => ({
  usePathname: () => mockPathname,
}));

function installMatchMedia(systemDark: boolean): void {
  window.matchMedia = jest.fn((q: string) => ({
    matches: q.includes('prefers-color-scheme') ? systemDark : false,
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
  })) as unknown as typeof window.matchMedia;
}

function tree(): ReactElement {
  return (
    <ThemeProvider>
      <p>page content</p>
      <PublicThemeToggle />
    </ThemeProvider>
  );
}

const htmlTheme = (): string | null => document.documentElement.getAttribute('data-theme');
const button = (): HTMLElement => screen.getByRole('button', { name: 'Theme' });
const spacer = (): HTMLElement | null => screen.queryByTestId('theme-toggle-spacer');

function openMenu(): void {
  fireEvent.click(button());
}

beforeEach(() => {
  mockPathname = '/l/x';
  localStorage.clear();
  document.documentElement.setAttribute('data-theme', 'light');
  installMatchMedia(false);
});

describe('PublicThemeToggle', () => {
  it('renders nothing on an app path', () => {
    mockPathname = '/dashboard';
    render(tree());
    expect(screen.queryByRole('button', { name: 'Theme' })).toBeNull();
    expect(spacer()).toBeNull();
  });

  it('renders the button and spacer on a public path', () => {
    render(tree());
    expect(button()).toBeTruthy();
    expect(button().getAttribute('aria-haspopup')).toBe('menu');
    expect(button().getAttribute('aria-expanded')).toBe('false');
    expect(spacer()).not.toBeNull();
  });

  it('hides when navigating into the app and shows again on the way out', () => {
    const view = render(tree());
    expect(button()).toBeTruthy();
    mockPathname = '/dashboard';
    view.rerender(tree());
    expect(screen.queryByRole('button', { name: 'Theme' })).toBeNull();
    expect(spacer()).toBeNull();
    mockPathname = '/p/abc';
    view.rerender(tree());
    expect(button()).toBeTruthy();
  });

  it('lists System, Light, Dark, Dugout with the current one checked', () => {
    localStorage.setItem('dos_theme', 'dugout');
    render(tree());
    openMenu();
    expect(button().getAttribute('aria-expanded')).toBe('true');
    const items = screen.getAllByRole('menuitemradio');
    expect(items).toEqual(
      ['System', 'Light', 'Dark', 'Dugout'].map((name) => screen.getByRole('menuitemradio', { name })),
    );
    expect(items.map((i) => i.getAttribute('aria-checked'))).toEqual(['false', 'false', 'false', 'true']);
  });

  it('choosing Dark sets the preference and re-themes the page', () => {
    render(tree());
    openMenu();
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Dark' }));
    expect(localStorage.getItem('dos_theme')).toBe('dark');
    expect(htmlTheme()).toBe('dark');
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('shows the icon for the applied theme, resolving System from the OS', () => {
    installMatchMedia(true);
    render(tree());
    expect(button().getAttribute('data-icon')).toBe('moon');
    openMenu();
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Light' }));
    expect(button().getAttribute('data-icon')).toBe('sun');
    openMenu();
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Dugout' }));
    expect(button().getAttribute('data-icon')).toBe('ball');
  });

  it('arrow keys move focus between items', () => {
    render(tree());
    openMenu();
    const items = screen.getAllByRole('menuitemradio');
    expect(document.activeElement).toBe(items[0]);
    fireEvent.keyDown(items[0], { key: 'ArrowDown' });
    expect(document.activeElement).toBe(items[1]);
    fireEvent.keyDown(items[1], { key: 'ArrowUp' });
    fireEvent.keyDown(items[0], { key: 'ArrowUp' });
    expect(document.activeElement).toBe(items[3]);
  });

  it('Escape closes the menu and focuses the button', () => {
    render(tree());
    openMenu();
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(button());
  });

  it('a tap or click outside closes the menu (pointerdown, which iOS sends for any tap)', () => {
    render(tree());
    openMenu();
    act(() => {
      fireEvent.pointerDown(screen.getByText('page content'));
    });
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('closes when the page changes, and stays closed on the way back', () => {
    const view = render(tree());
    openMenu();
    mockPathname = '/l/y';
    view.rerender(tree());
    expect(screen.queryByRole('menu')).toBeNull();
    mockPathname = '/dashboard';
    view.rerender(tree());
    mockPathname = '/l/x';
    view.rerender(tree());
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('closes when focus leaves the picker', () => {
    render(
      <ThemeProvider>
        <a href="/elsewhere">elsewhere</a>
        <PublicThemeToggle />
      </ThemeProvider>,
    );
    openMenu();
    const outside = screen.getByText('elsewhere');
    fireEvent.blur(screen.getAllByRole('menuitemradio')[0], { relatedTarget: outside });
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('stays open when focus drops to nothing (Safari clicking a menu item), so the click lands', () => {
    render(tree());
    openMenu();
    fireEvent.blur(screen.getAllByRole('menuitemradio')[0], { relatedTarget: null });
    expect(screen.queryByRole('menu')).not.toBeNull();
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Dark' }));
    expect(localStorage.getItem('dos_theme')).toBe('dark');
  });

  it('keeps menu items out of the Tab order (arrow keys move between them)', () => {
    render(tree());
    openMenu();
    const items = screen.getAllByRole('menuitemradio');
    expect(items).toHaveLength(4);
    for (const item of items) {
      expect(item.getAttribute('tabindex')).toBe('-1');
    }
  });

  it.each([
    ['Tab', false],
    ['Shift+Tab', true],
  ])('%s from an item closes the menu and lets the browser move on from the button', (_label, shiftKey) => {
    render(tree());
    openMenu();
    const item = screen.getAllByRole('menuitemradio')[1];
    item.focus();
    // fireEvent returns false when a handler called preventDefault.
    const notPrevented = fireEvent.keyDown(item, { key: 'Tab', shiftKey });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(button().getAttribute('aria-expanded')).toBe('false');
    // The browser's own Tab runs after keydown, from the focused button: Tab goes
    // to whatever follows it, Shift+Tab to whatever precedes it.
    expect(document.activeElement).toBe(button());
    expect(notPrevented).toBe(true);
  });

  it('gives menu items a visible keyboard focus ring', () => {
    render(tree());
    openMenu();
    for (const item of screen.getAllByRole('menuitemradio')) {
      const classes = item.className.split(/\s+/);
      expect(classes).toEqual(expect.arrayContaining(['focus-visible:ring-2', 'focus-visible:ring-brand-500']));
    }
  });

  it('Escape on the button closes the menu', () => {
    render(tree());
    openMenu();
    fireEvent.keyDown(button(), { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('button and spacer are hidden when printing', () => {
    render(tree());
    expect(spacer()?.className).toContain('print:hidden');
    expect(button().closest('.print\\:hidden')).not.toBeNull();
  });
});

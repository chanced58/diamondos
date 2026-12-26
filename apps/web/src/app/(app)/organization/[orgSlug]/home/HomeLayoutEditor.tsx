'use client';

import { useEffect, useRef, useState, type JSX } from 'react';
import { useRouter } from 'next/navigation';
import {
  DEFAULT_ORGANIZATION_HOME_LAYOUT,
  moveHomeSection,
  organizationHomeLayout,
  type HomeSectionMove,
  type OrganizationHomeLayout,
  type OrganizationHomeSection,
} from '@baseball/shared';
import type { HomeSectionNote } from '@/lib/services/organizations/organization-home-layout';
import { saveOrganizationHomeLayoutAction } from './actions';

const SECTION_LABEL: Record<OrganizationHomeSection, string> = {
  register: 'Register banner',
  announcements: 'Announcements',
  leagues: 'Leagues',
  sponsors: 'Our sponsors',
};

const SMALL_BUTTON = 'rounded border border-gray-300 px-2 py-1 text-xs text-gray-700 disabled:opacity-40';
const SECONDARY_BUTTON =
  'rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50';

function sameLayout(a: OrganizationHomeLayout, b: OrganizationHomeLayout): boolean {
  return a.main.join() === b.main.join() && a.side.join() === b.side.join();
}

/**
 * Arranges the organization home page: each section in the main or side
 * column, in order. Moves change a draft; Save layout publishes it at once, so
 * visitors never see a half-arranged page.
 */
export function HomeLayoutEditor({
  organizationId,
  initial,
  notes,
}: {
  organizationId: string;
  initial: OrganizationHomeLayout;
  notes: Record<OrganizationHomeSection, HomeSectionNote>;
}): JSX.Element {
  const router = useRouter();
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const editorRef = useRef<HTMLDivElement>(null);
  const lastMove = useRef<{ section: OrganizationHomeSection; move: HomeSectionMove } | null>(null);
  const dirty = !sameLayout(draft, saved);

  // Follow a layout saved elsewhere. A refresh bringing the layout already
  // known here (the one just saved included) keeps the draft and its moves.
  const knownLayout = useRef(initial);
  const hasUnsavedMoves = useRef(false);
  hasUnsavedMoves.current = dirty;
  const initialKey = JSON.stringify([initial.main, initial.side]);
  useEffect(() => {
    const [main, side] = JSON.parse(initialKey) as [OrganizationHomeSection[], OrganizationHomeSection[]];
    if (sameLayout({ main, side }, knownLayout.current)) return;
    knownLayout.current = { main, side };
    setSaved({ main, side });
    setDraft({ main, side });
    setNotice(hasUnsavedMoves.current ? 'Another admin changed this layout, so your unsaved changes were replaced.' : null);
  }, [initialKey]);

  // A move can disable or remove the button that made it: keep focus on the section.
  useEffect(() => {
    const moved = lastMove.current;
    if (!moved) return;
    lastMove.current = null;
    const row = editorRef.current?.querySelector<HTMLElement>(`[data-section="${moved.section}"]`);
    const button = row?.querySelector<HTMLButtonElement>(`[data-move="${moved.move}"]:not(:disabled)`);
    (button ?? row)?.focus();
  }, [draft]);

  function change(next: OrganizationHomeLayout): void {
    setDraft(next);
    setError(null);
    setNotice(null);
  }

  function move(section: OrganizationHomeSection, how: HomeSectionMove): void {
    lastMove.current = { section, move: how };
    change(moveHomeSection(draft, section, how));
  }

  async function save(): Promise<void> {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const message = await saveOrganizationHomeLayoutAction({ organizationId, layout: draft });
      if (message) {
        setError(message);
        return;
      }
      knownLayout.current = draft;
      setSaved(draft);
      setNotice('Layout saved.');
      router.refresh();
    } catch (err) {
      console.error('[organization-home] save layout request failed:', err);
      setError('Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  const column = (id: 'main' | 'side') => (
    <LayoutColumn id={id} sections={draft[id]} notes={notes} disabled={busy} onMove={move} />
  );

  return (
    <section aria-labelledby="home-layout-heading" className="space-y-4 rounded-lg border border-gray-200 bg-white p-4">
      <div>
        <h2 id="home-layout-heading" className="text-lg font-bold text-gray-900">
          Page layout
        </h2>
        <p className="text-sm text-gray-600">
          Choose where each section sits under your name and logo. Phones show one column: the main column, then the side
          column.
        </p>
      </div>
      <div ref={editorRef} className="grid gap-4 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        {column('main')}
        {column('side')}
      </div>
      {error ? (
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void save()}
          disabled={busy || !dirty}
          className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
        >
          {busy ? 'Saving…' : 'Save layout'}
        </button>
        <button type="button" onClick={() => change(saved)} disabled={busy || !dirty} className={SECONDARY_BUTTON}>
          Undo changes
        </button>
        <button
          type="button"
          onClick={() => change(organizationHomeLayout(null))}
          disabled={busy || sameLayout(draft, DEFAULT_ORGANIZATION_HOME_LAYOUT)}
          className={SECONDARY_BUTTON}
        >
          Reset to default
        </button>
        <p role="status" className="text-sm text-gray-600">
          {notice ?? (dirty ? 'You have unsaved changes.' : '')}
        </p>
      </div>
    </section>
  );
}

function LayoutColumn({
  id,
  sections,
  notes,
  disabled,
  onMove,
}: {
  id: 'main' | 'side';
  sections: OrganizationHomeSection[];
  notes: Record<OrganizationHomeSection, HomeSectionNote>;
  disabled: boolean;
  onMove: (section: OrganizationHomeSection, move: HomeSectionMove) => void;
}): JSX.Element {
  const title = id === 'main' ? 'Main column' : 'Side column';
  const other = id === 'main' ? 'side' : 'main';
  return (
    <div className="rounded-lg border border-dashed border-gray-300 bg-gray-50 p-3">
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">{title}</h3>
      {sections.length === 0 ? (
        <p className="text-sm text-gray-500">
          {id === 'side' ? 'Empty: the main column takes the full width.' : 'Empty: the side column takes the full width.'}
        </p>
      ) : null}
      <ul aria-label={title} className="space-y-2">
        {sections.map((section, index) => {
          const label = SECTION_LABEL[section];
          return (
            <li
              key={section}
              data-section={section}
              tabIndex={-1}
              className="rounded-lg border border-gray-200 bg-white p-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
            >
              <p className="font-medium text-gray-900">{label}</p>
              <p className="text-xs text-gray-500">{notes[section].note}</p>
              <div className="mt-2 flex flex-wrap gap-1">
                <button
                  type="button"
                  data-move="up"
                  aria-label={`Move ${label} up`}
                  disabled={disabled || index === 0}
                  onClick={() => onMove(section, 'up')}
                  className={SMALL_BUTTON}
                >
                  ▲
                </button>
                <button
                  type="button"
                  data-move="down"
                  aria-label={`Move ${label} down`}
                  disabled={disabled || index === sections.length - 1}
                  onClick={() => onMove(section, 'down')}
                  className={SMALL_BUTTON}
                >
                  ▼
                </button>
                <button
                  type="button"
                  data-move={other}
                  aria-label={`Move ${label} to ${other} column`}
                  disabled={disabled}
                  onClick={() => onMove(section, other)}
                  className={SMALL_BUTTON}
                >
                  {other === 'side' ? 'To side column' : 'To main column'}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

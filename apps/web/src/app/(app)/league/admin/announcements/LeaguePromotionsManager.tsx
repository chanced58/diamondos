'use client';

import { useEffect, useState, type JSX, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { promotionStatus, type PromotionDisplay, type PromotionKind, type PromotionStatus } from '@baseball/shared';
import type {
  AdminAnnouncement,
  AdminSponsorAd,
  LeaguePromotionsAdminView,
} from '@/lib/services/league-admin/league-promotions';
import {
  deleteLeagueAnnouncementAction,
  deleteLeagueSponsorAdAction,
  moveLeagueAnnouncementAction,
  moveLeagueSponsorAdAction,
  setLeaguePromotionDisplayAction,
} from './actions';
import { AnnouncementForm } from './AnnouncementForm';
import { DisplayChoice } from './DisplayChoice';
import { SponsorAdForm } from './SponsorAdForm';

const STATUS_LABEL: Record<PromotionStatus, string> = { showing: 'Showing', scheduled: 'Scheduled', ended: 'Ended' };
const STATUS_CLASS: Record<PromotionStatus, string> = {
  showing: 'bg-green-100 text-green-800',
  scheduled: 'bg-amber-100 text-amber-800',
  ended: 'bg-gray-100 text-gray-600',
};

/** What the manager is editing: nothing, a new item, or an existing one. */
type Editing = { kind: PromotionKind; id: string | null } | null;

/**
 * League admin: the league's announcements and sponsor ads for the league
 * home, with how each kind shows (hidden, constant or slideshow). On the league
 * admin page and the platform admin league page. Read-only when the league's
 * plan lacks league management.
 */
export function LeaguePromotionsManager({
  leagueId,
  initial,
}: {
  leagueId: string;
  initial: LeaguePromotionsAdminView;
}): JSX.Element {
  const router = useRouter();
  const [editing, setEditing] = useState<Editing>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [displays, setDisplays] = useState<Record<PromotionKind, PromotionDisplay>>({
    announcements: initial.announcementsDisplay,
    sponsorAds: initial.sponsorAdsDisplay,
  });
  // A refresh brings the saved settings (another admin may have changed them): follow them.
  useEffect(() => {
    setDisplays({ announcements: initial.announcementsDisplay, sponsorAds: initial.sponsorAdsDisplay });
  }, [initial.announcementsDisplay, initial.sponsorAdsDisplay]);
  const locked = !initial.allowed || busy;
  const now = new Date();

  async function act(action: () => Promise<string | null>): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const message = await action();
      if (message) {
        setError(message);
        return;
      }
      router.refresh();
    } catch (err) {
      console.error('[league-promotions] request failed:', err);
      setError('Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  function changeDisplay(kind: PromotionKind, display: PromotionDisplay): void {
    const previous = displays[kind];
    setDisplays((current) => ({ ...current, [kind]: display }));
    const restore = () => setDisplays((current) => ({ ...current, [kind]: previous }));
    void act(async () => {
      try {
        const message = await setLeaguePromotionDisplayAction(leagueId, kind, display);
        if (message) restore();
        return message;
      } catch (err) {
        restore();
        throw err;
      }
    });
  }

  function saved(): void {
    setEditing(null);
    router.refresh();
  }

  function remove(kind: PromotionKind, id: string, name: string): void {
    if (!window.confirm(`Delete "${name}"? This can't be undone.`)) return;
    void act(() => (kind === 'announcements' ? deleteLeagueAnnouncementAction(leagueId, id) : deleteLeagueSponsorAdAction(leagueId, id)));
  }

  function move(kind: PromotionKind, id: string, direction: 'up' | 'down'): void {
    void act(() =>
      kind === 'announcements'
        ? moveLeagueAnnouncementAction(leagueId, id, direction)
        : moveLeagueSponsorAdAction(leagueId, id, direction),
    );
  }

  const announcementBeingEdited = editing?.kind === 'announcements' && editing.id
    ? initial.announcements.find((item) => item.id === editing.id) ?? null
    : null;
  const adBeingEdited = editing?.kind === 'sponsorAds' && editing.id
    ? initial.sponsorAds.find((item) => item.id === editing.id) ?? null
    : null;

  return (
    <div className="space-y-8">
      {!initial.allowed ? (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {"Your league's plan doesn't include announcements and sponsor ads, so they're hidden from the league page."}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </p>
      ) : null}

      <Panel
        title="Announcements"
        intro="League news under the top of the league page."
        display={<DisplayChoice name="announcements-display" value={displays.announcements} disabled={locked} onChange={(d) => changeDisplay('announcements', d)} />}
        addLabel="Add announcement"
        canAdd={!locked && editing === null}
        onAdd={() => setEditing({ kind: 'announcements', id: null })}
        form={
          editing?.kind === 'announcements' ? (
            <AnnouncementForm key={editing.id ?? 'new'} leagueId={leagueId} item={announcementBeingEdited} onSaved={saved} onCancel={() => setEditing(null)} />
          ) : null
        }
        empty="No announcements yet."
        rows={initial.announcements.map((item: AdminAnnouncement, index) => (
          <ItemRow
            key={item.id}
            name={item.title}
            status={promotionStatus({ startsAt: null, endsAt: item.endsAt }, now)}
            first={index === 0}
            last={index === initial.announcements.length - 1}
            disabled={locked}
            onMove={(direction) => move('announcements', item.id, direction)}
            onEdit={() => setEditing({ kind: 'announcements', id: item.id })}
            onDelete={() => remove('announcements', item.id, item.title)}
          />
        ))}
      />

      <Panel
        title="Sponsor ads"
        intro="Sponsor photos in “Our sponsors”, after the standings. Each ad shows only between its dates."
        display={<DisplayChoice name="sponsor-ads-display" value={displays.sponsorAds} disabled={locked} onChange={(d) => changeDisplay('sponsorAds', d)} />}
        addLabel="Add sponsor ad"
        canAdd={!locked && editing === null}
        onAdd={() => setEditing({ kind: 'sponsorAds', id: null })}
        form={
          editing?.kind === 'sponsorAds' ? (
            <SponsorAdForm key={editing.id ?? 'new'} leagueId={leagueId} item={adBeingEdited} onSaved={saved} onCancel={() => setEditing(null)} />
          ) : null
        }
        empty="No sponsor ads yet."
        rows={initial.sponsorAds.map((item: AdminSponsorAd, index) => (
          <ItemRow
            key={item.id}
            name={item.sponsorName}
            status={promotionStatus({ startsAt: item.startsAt, endsAt: item.endsAt }, now)}
            first={index === 0}
            last={index === initial.sponsorAds.length - 1}
            disabled={locked}
            onMove={(direction) => move('sponsorAds', item.id, direction)}
            onEdit={() => setEditing({ kind: 'sponsorAds', id: item.id })}
            onDelete={() => remove('sponsorAds', item.id, item.sponsorName)}
          />
        ))}
      />
    </div>
  );
}

function Panel({
  title,
  intro,
  display,
  addLabel,
  canAdd,
  onAdd,
  form,
  empty,
  rows,
}: {
  title: string;
  intro: string;
  display: ReactNode;
  addLabel: string;
  canAdd: boolean;
  onAdd: () => void;
  form: ReactNode;
  empty: string;
  rows: ReactNode[];
}): JSX.Element {
  const headingId = `${title.toLowerCase().replace(/\s+/g, '-')}-heading`;
  return (
    <section aria-labelledby={headingId} className="space-y-3 rounded-lg border border-gray-200 bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id={headingId} className="text-lg font-bold text-gray-900">
            {title}
          </h2>
          <p className="text-sm text-gray-600">{intro}</p>
        </div>
        {display}
      </div>
      {rows.length > 0 ? <ul className="divide-y divide-gray-100">{rows}</ul> : <p className="text-sm text-gray-500">{empty}</p>}
      {form ?? (
        <button
          type="button"
          onClick={onAdd}
          disabled={!canAdd}
          className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
        >
          {addLabel}
        </button>
      )}
    </section>
  );
}

function ItemRow({
  name,
  status,
  first,
  last,
  disabled,
  onMove,
  onEdit,
  onDelete,
}: {
  name: string;
  status: PromotionStatus;
  first: boolean;
  last: boolean;
  disabled: boolean;
  onMove: (direction: 'up' | 'down') => void;
  onEdit: () => void;
  onDelete: () => void;
}): JSX.Element {
  const small = 'rounded border border-gray-300 px-2 py-1 text-xs text-gray-700 disabled:opacity-40';
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 py-2">
      <div className="flex items-center gap-2">
        <span className="font-medium text-gray-900">{name}</span>
        <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_CLASS[status]}`}>{STATUS_LABEL[status]}</span>
      </div>
      <div className="flex gap-1">
        <button type="button" aria-label={`Move up ${name}`} disabled={disabled || first} onClick={() => onMove('up')} className={small}>
          ▲
        </button>
        <button type="button" aria-label={`Move down ${name}`} disabled={disabled || last} onClick={() => onMove('down')} className={small}>
          ▼
        </button>
        <button type="button" aria-label={`Edit ${name}`} disabled={disabled} onClick={onEdit} className={small}>
          Edit
        </button>
        <button type="button" aria-label={`Delete ${name}`} disabled={disabled} onClick={onDelete} className={small}>
          Delete
        </button>
      </div>
    </li>
  );
}

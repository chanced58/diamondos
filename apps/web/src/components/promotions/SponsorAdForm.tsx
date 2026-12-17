'use client';

import { useState, type JSX } from 'react';
import { promotionDatesForForm } from '@baseball/shared';
import type { AdminSponsorAd } from '@/lib/services/promotions/promotion-core';
import type { LeagueOrOrganizationOwner as PromotionOwner } from '@/lib/services/promotions/owner';
import type { SponsorAdFields } from './promotion-form';
import { PromotionPhotoInput, type PromotionPhoto } from './PromotionPhotoInput';
import { INPUT_CLASS, LABEL_CLASS, dateOrNull, formTimeZone } from './promotion-form';

/** Add or edit a sponsor ad: sponsor name, photo, optional link, start and end dates. */
export function SponsorAdForm({
  owner,
  item,
  onSave,
  onSaved,
  onCancel,
}: {
  owner: PromotionOwner;
  /** Saves the form's fields for the owner; answers an error message or null. */
  onSave: (fields: SponsorAdFields) => Promise<string | null>;
  item: AdminSponsorAd | null;
  onSaved: () => void;
  onCancel: () => void;
}): JSX.Element {
  // The row as the form opened it: a refresh while editing must not move the
  // stale-edit check to a newer version or change which dates count as untouched.
  const [opened] = useState(item ? { id: item.id, updatedAt: item.updatedAt, timeZone: item.timeZone } : null);
  const [initialDates] = useState(() => (item ? promotionDatesForForm({ startsAt: item.startsAt, endsAt: item.endsAt, timeZone: item.timeZone }) : null));
  const [sponsorName, setSponsorName] = useState(item?.sponsorName ?? '');
  const [linkUrl, setLinkUrl] = useState(item?.linkUrl ?? '');
  const [startsOn, setStartsOn] = useState(initialDates?.startsOn ?? '');
  const [endsOn, setEndsOn] = useState(initialDates?.endsOn ?? '');
  const [photo, setPhoto] = useState<PromotionPhoto | null>(item ? { path: item.imagePath, url: item.imageUrl } : null);
  const [showOnLeagueHomes, setShowOnLeagueHomes] = useState(item?.showOnLeagueHomes === true);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    if (uploading) return;
    if (!photo) {
      setError('Add a photo for the ad.');
      return;
    }
    setSaving(true);
    setError(null);
    const dates = { startsOn: dateOrNull(startsOn), endsOn: dateOrNull(endsOn) };
    try {
      const message = await onSave({
        ...(opened ? { id: opened.id, expectedUpdatedAt: opened.updatedAt } : {}),
        sponsorName,
        imagePath: photo.path,
        linkUrl: linkUrl.trim() === '' ? null : linkUrl,
        startsOn: dates.startsOn,
        endsOn: dates.endsOn,
        timeZone: formTimeZone(initialDates, dates, opened?.timeZone ?? null),
        ...(owner.kind === 'organization' ? { showOnLeagueHomes } : {}),
      });
      if (message) {
        setError(message);
        return;
      }
      onSaved();
    } catch (err) {
      console.error('[promotions] save sponsor ad request failed:', err);
      setError('Could not save. Try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="space-y-3 rounded-lg border border-gray-200 bg-gray-50 p-4">
      <label className="block text-sm">
        <span className={LABEL_CLASS}>Sponsor name</span>
        <input className={INPUT_CLASS} value={sponsorName} maxLength={80} required onChange={(e) => setSponsorName(e.target.value)} />
      </label>
      <PromotionPhotoInput owner={owner} kind="sponsorAds" value={photo} onChange={setPhoto} disabled={saving} onUploadingChange={setUploading} optional={false} />
      <label className="block text-sm">
        <span className={LABEL_CLASS}>{"Link to the sponsor's site (optional)"}</span>
        <input
          className={INPUT_CLASS}
          type="url"
          placeholder="https://"
          value={linkUrl}
          onChange={(e) => setLinkUrl(e.target.value)}
        />
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm">
          <span className={LABEL_CLASS}>Start date</span>
          <input className={INPUT_CLASS} type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />
        </label>
        <label className="block text-sm">
          <span className={LABEL_CLASS}>End date</span>
          <input className={INPUT_CLASS} type="date" value={endsOn} onChange={(e) => setEndsOn(e.target.value)} />
        </label>
      </div>
      <p className="text-xs text-gray-500">The ad shows from the start of its start date through the end of its end date. Leave either empty for no limit.</p>
      {owner.kind === 'organization' ? (
        <label className="flex items-center gap-2 text-sm text-gray-700">
          <input type="checkbox" checked={showOnLeagueHomes} onChange={(e) => setShowOnLeagueHomes(e.target.checked)} />
          Also show on league home pages
        </label>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      ) : null}
      <div className="flex gap-2">
        <button type="submit" disabled={saving || uploading} className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
          {saving ? 'Saving…' : 'Save sponsor ad'}
        </button>
        <button type="button" onClick={onCancel} disabled={saving} className="rounded-lg border border-gray-300 px-4 py-2 text-sm text-gray-700 disabled:opacity-50">
          Cancel
        </button>
      </div>
    </form>
  );
}

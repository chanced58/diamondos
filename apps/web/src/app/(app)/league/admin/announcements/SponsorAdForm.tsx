'use client';

import { useState, type JSX } from 'react';
import { promotionDatesForForm } from '@baseball/shared';
import type { AdminSponsorAd } from '@/lib/services/league-admin/league-promotions';
import { saveLeagueSponsorAdAction } from './actions';
import { PromotionPhotoInput, type PromotionPhoto } from './PromotionPhotoInput';
import { INPUT_CLASS, LABEL_CLASS, dateOrNull, formTimeZone } from './promotion-form';

/** Add or edit a sponsor ad: sponsor name, photo, optional link, start and end dates. */
export function SponsorAdForm({
  leagueId,
  item,
  onSaved,
  onCancel,
}: {
  leagueId: string;
  item: AdminSponsorAd | null;
  onSaved: () => void;
  onCancel: () => void;
}): JSX.Element {
  const initialDates = item ? promotionDatesForForm({ startsAt: item.startsAt, endsAt: item.endsAt, timeZone: item.timeZone }) : null;
  const [sponsorName, setSponsorName] = useState(item?.sponsorName ?? '');
  const [linkUrl, setLinkUrl] = useState(item?.linkUrl ?? '');
  const [startsOn, setStartsOn] = useState(initialDates?.startsOn ?? '');
  const [endsOn, setEndsOn] = useState(initialDates?.endsOn ?? '');
  const [photo, setPhoto] = useState<PromotionPhoto | null>(item ? { path: item.imagePath, url: item.imageUrl } : null);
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
      const message = await saveLeagueSponsorAdAction({
        leagueId,
        ...(item ? { id: item.id, expectedUpdatedAt: item.updatedAt } : {}),
        sponsorName,
        imagePath: photo.path,
        linkUrl: linkUrl.trim() === '' ? null : linkUrl,
        startsOn: dates.startsOn,
        endsOn: dates.endsOn,
        timeZone: formTimeZone(initialDates, dates, item?.timeZone ?? null),
      });
      if (message) {
        setError(message);
        return;
      }
      onSaved();
    } catch (err) {
      console.error('[league-promotions] save sponsor ad request failed:', err);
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
      <PromotionPhotoInput leagueId={leagueId} kind="sponsorAds" value={photo} onChange={setPhoto} disabled={saving} onUploadingChange={setUploading} optional={false} />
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

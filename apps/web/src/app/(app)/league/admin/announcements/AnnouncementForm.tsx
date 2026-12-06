'use client';

import { useState, type JSX } from 'react';
import { promotionDatesForForm } from '@baseball/shared';
import type { AdminAnnouncement } from '@/lib/services/league-admin/league-promotions';
import { saveLeagueAnnouncementAction } from './actions';
import { PromotionPhotoInput, type PromotionPhoto } from './PromotionPhotoInput';
import { INPUT_CLASS, LABEL_CLASS, dateOrNull, formTimeZone } from './promotion-form';

/** Add or edit an announcement: title, message, optional photo, link and end date. */
export function AnnouncementForm({
  leagueId,
  item,
  onSaved,
  onCancel,
}: {
  leagueId: string;
  item: AdminAnnouncement | null;
  onSaved: () => void;
  onCancel: () => void;
}): JSX.Element {
  const initialDates = item ? promotionDatesForForm({ startsAt: null, endsAt: item.endsAt, timeZone: item.timeZone }) : null;
  const [title, setTitle] = useState(item?.title ?? '');
  const [body, setBody] = useState(item?.body ?? '');
  const [linkUrl, setLinkUrl] = useState(item?.linkUrl ?? '');
  const [endsOn, setEndsOn] = useState(initialDates?.endsOn ?? '');
  const [photo, setPhoto] = useState<PromotionPhoto | null>(
    item?.imagePath && item.imageUrl ? { path: item.imagePath, url: item.imageUrl } : null,
  );
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    if (uploading) return;
    setSaving(true);
    setError(null);
    const dates = { startsOn: null, endsOn: dateOrNull(endsOn) };
    try {
      const message = await saveLeagueAnnouncementAction({
        leagueId,
        ...(item ? { id: item.id, expectedUpdatedAt: item.updatedAt } : {}),
        title,
        body,
        imagePath: photo?.path ?? null,
        linkUrl: linkUrl.trim() === '' ? null : linkUrl,
        endsOn: dates.endsOn,
        timeZone: formTimeZone(initialDates, dates, item?.timeZone ?? null),
      });
      if (message) {
        setError(message);
        return;
      }
      onSaved();
    } catch (err) {
      console.error('[league-promotions] save announcement request failed:', err);
      setError('Could not save. Try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="space-y-3 rounded-lg border border-gray-200 bg-gray-50 p-4">
      <label className="block text-sm">
        <span className={LABEL_CLASS}>Title</span>
        <input className={INPUT_CLASS} value={title} maxLength={120} required onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label className="block text-sm">
        <span className={LABEL_CLASS}>Message</span>
        <textarea className={INPUT_CLASS} rows={4} value={body} maxLength={2000} onChange={(e) => setBody(e.target.value)} />
      </label>
      <PromotionPhotoInput leagueId={leagueId} kind="announcements" value={photo} onChange={setPhoto} disabled={saving} onUploadingChange={setUploading} optional />
      <label className="block text-sm">
        <span className={LABEL_CLASS}>Link (optional)</span>
        <input
          className={INPUT_CLASS}
          type="url"
          placeholder="https://"
          value={linkUrl}
          onChange={(e) => setLinkUrl(e.target.value)}
        />
      </label>
      <label className="block text-sm">
        <span className={LABEL_CLASS}>End date</span>
        <input className={INPUT_CLASS} type="date" value={endsOn} onChange={(e) => setEndsOn(e.target.value)} />
        <span className="mt-1 block text-xs text-gray-500">Shown through the end of this day. Leave empty to keep it up until you delete it.</span>
      </label>
      {error ? (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      ) : null}
      <div className="flex gap-2">
        <button type="submit" disabled={saving || uploading} className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
          {saving ? 'Saving…' : 'Save announcement'}
        </button>
        <button type="button" onClick={onCancel} disabled={saving} className="rounded-lg border border-gray-300 px-4 py-2 text-sm text-gray-700 disabled:opacity-50">
          Cancel
        </button>
      </div>
    </form>
  );
}

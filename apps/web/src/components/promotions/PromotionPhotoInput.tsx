'use client';

import { useState, type JSX } from 'react';
import NextImage from 'next/image';
import type { PromotionKind } from '@baseball/shared';
import type { PromotionOwner } from '@/lib/services/promotions/owner';

const OWNER_FIELD = {
  league: 'leagueId',
  organization: 'organizationId',
  team: 'teamId',
  opponent_team: 'opponentTeamId',
} as const;

export interface PromotionPhoto {
  path: string;
  url: string;
}

/**
 * Picks a photo and uploads it at once to /api/league/media; the form saves
 * the returned path. The preview shows the photo whole, never cropped.
 */
export function PromotionPhotoInput({
  owner,
  kind,
  value,
  onChange,
  disabled,
  optional,
  onUploadingChange,
}: {
  owner: PromotionOwner;
  kind: PromotionKind;
  value: PromotionPhoto | null;
  onChange: (photo: PromotionPhoto | null) => void;
  disabled: boolean;
  optional: boolean;
  /** Told when an upload starts and ends, so the form can hold its Save until the photo is in. */
  onUploadingChange?: (uploading: boolean) => void;
}): JSX.Element {
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputId = `${kind}-photo`;

  async function upload(file: File): Promise<void> {
    setUploading(true);
    onUploadingChange?.(true);
    setError(null);
    try {
      const form = new FormData();
      form.append('file', file);
      form.append(OWNER_FIELD[owner.kind], owner.id);
      form.append('kind', kind);
      const response = await fetch('/api/league/media', { method: 'POST', body: form });
      const body = (await response.json().catch(() => ({}))) as { path?: string; publicUrl?: string; error?: string };
      if (!response.ok || !body.path || !body.publicUrl) {
        setError(body.error ?? 'Upload failed. Please try again.');
        return;
      }
      onChange({ path: body.path, url: body.publicUrl });
    } catch (err) {
      console.error('[promotions] photo upload request failed:', err);
      setError('Upload failed. Please try again.');
    } finally {
      setUploading(false);
      onUploadingChange?.(false);
    }
  }

  return (
    <div className="space-y-2">
      <label htmlFor={inputId} className="block text-xs font-medium text-gray-500">
        Photo{optional ? ' (optional)' : ''}
      </label>
      {value ? (
        <div className="flex aspect-[3/2] w-48 items-center justify-center overflow-hidden rounded border border-gray-200 bg-white">
          <NextImage unoptimized src={value.url} alt="Photo preview" width={480} height={320} className="h-full w-full object-contain" />
        </div>
      ) : null}
      <div className="flex items-center gap-3">
        <input
          id={inputId}
          aria-label="Photo"
          type="file"
          accept="image/png,image/jpeg,image/webp"
          disabled={disabled || uploading}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void upload(file);
          }}
          className="text-sm"
        />
        {value && optional ? (
          <button type="button" disabled={disabled} onClick={() => onChange(null)} className="text-sm text-gray-600 underline">
            Remove photo
          </button>
        ) : null}
      </div>
      <p className="text-xs text-gray-500">PNG, JPEG or WebP, up to 5 MB.{uploading ? ' Uploading…' : ''}</p>
      {error ? (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      ) : null}
    </div>
  );
}

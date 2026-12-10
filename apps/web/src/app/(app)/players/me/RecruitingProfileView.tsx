import type { JSX, ReactNode } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { PlayerProfile } from '@baseball/shared';
import { PLAYER_MEDIA_BUCKET } from '@/lib/player-pro';
import type { RecruitingProfileForEditor } from '@/lib/player-profile-load';
import { ProfileEditor } from './ProfileEditor';
import { PhotoUpload } from './PhotoUpload';
import { PublishToggle } from './PublishToggle';
import { HighlightsManager } from './HighlightsManager';
import { GalleryManager } from './GalleryManager';
import { CareerStats } from './CareerStats';
import { proBadge } from './pro-badge';

/** A date in UTC, since the server doesn't know the viewer's zone. */
export function formatProfileDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

interface Props {
  data: RecruitingProfileForEditor & { profile: PlayerProfile };
  /** Client used only to build public photo URLs. */
  db: SupabaseClient;
  title: string;
  subtitle: string;
  careerNote: string;
  /** The owner's login when someone else (a parent) is editing; omitted on /players/me. */
  ownerUserId?: string;
  /** Extra links under the header. */
  links?: ReactNode;
}

/** The recruiting page editor, shared by /players/me and the parent page /players/profile/[userId]. */
export function RecruitingProfileView({ data, db, title, subtitle, careerNote, ownerUserId, links }: Props): JSX.Element {
  const { profile, proStatus, highlights, photos, lastEditedBy } = data;
  const { isPro } = proStatus;
  const badge = proBadge(proStatus, formatProfileDate);

  const firstName = data.firstName || 'Player';
  const lastName = data.lastName;
  const initials = `${firstName.charAt(0) || '?'}${lastName.charAt(0) || ''}`.toUpperCase();
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? process.env.APP_URL ?? '';
  const publicUrl = profile.handle && appUrl ? `${appUrl}/p/${profile.handle}` : null;

  // Built here: GalleryManager is a client component, so it can take data but not a function.
  const galleryPhotos = photos.map((photo) => ({
    ...photo,
    publicUrl: db.storage.from(PLAYER_MEDIA_BUCKET).getPublicUrl(photo.storagePath).data.publicUrl,
  }));

  return (
    <div className="p-6 md:p-8 max-w-4xl mx-auto space-y-6">
      <header className="flex items-start justify-between gap-4 mb-2">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">{title}</h1>
          <p className="text-sm text-gray-500 mt-1">{subtitle}</p>
          {lastEditedBy && (
            <p className="text-xs text-gray-500 mt-1">
              {`Last edited by ${lastEditedBy.name}, `}
              <time dateTime={lastEditedBy.at}>{formatProfileDate(lastEditedBy.at)}</time>
            </p>
          )}
          {links}
        </div>
        <div className="shrink-0 text-right">
          <span
            className={`inline-block text-xs font-semibold px-2.5 py-1 rounded-full ${
              isPro
                ? 'bg-amber-50 text-amber-800 border border-amber-200'
                : 'bg-gray-50 text-gray-600 border border-gray-200'
            }`}
          >
            {badge.label}
          </span>
          {badge.note && <p className="text-xs text-gray-500 mt-1">{badge.note}</p>}
        </div>
      </header>

      <PublishToggle
        isPublic={profile.isPublic}
        isPro={isPro}
        handle={profile.handle}
        publicUrl={publicUrl}
        ownerUserId={ownerUserId}
      />

      <PhotoUpload currentUrl={profile.profilePhotoUrl} isPro={isPro} initials={initials} ownerUserId={ownerUserId} />

      <ProfileEditor profile={profile} ownerUserId={ownerUserId} />

      <HighlightsManager highlights={highlights} isPro={isPro} ownerUserId={ownerUserId} />

      <GalleryManager photos={galleryPhotos} isPro={isPro} ownerUserId={ownerUserId} />

      <section className="bg-white border border-gray-200 rounded-xl p-6">
        <h2 className="text-base font-semibold text-gray-900 mb-4">Career stats</h2>
        <p className="text-xs text-gray-500 mb-5">{careerNote}</p>
        <CareerStats userId={profile.userId} firstName={firstName} lastName={lastName} />
      </section>
    </div>
  );
}

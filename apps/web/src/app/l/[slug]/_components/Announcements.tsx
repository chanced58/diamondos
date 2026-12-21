import type { JSX } from 'react';
import NextImage from 'next/image';
import type { LeagueHomeAnnouncement, LeagueHomePromotionBlock } from '@baseball/shared';
import { PromoSlideshow } from './PromoSlideshow';

/**
 * The league's current announcements: a stack of cards, or one at a time.
 * Nothing without any. `narrow`: in a side column from the `lg` width, where a
 * photo sits above its text.
 */
export function Announcements({
  block,
  narrow = false,
}: {
  block: LeagueHomePromotionBlock<LeagueHomeAnnouncement> | null;
  narrow?: boolean;
}): JSX.Element | null {
  if (!block || block.items.length === 0) return null;
  const cards = block.items.map((item) => <AnnouncementCard key={item.id} item={item} narrow={narrow} />);
  return (
    <section>
      <h2 className="display mb-3 text-xl font-bold">Announcements</h2>
      {block.display === 'slideshow' ? (
        <PromoSlideshow label="Announcements" slides={cards} />
      ) : (
        <div className="space-y-3">{cards}</div>
      )}
    </section>
  );
}

function AnnouncementCard({ item, narrow }: { item: LeagueHomeAnnouncement; narrow: boolean }): JSX.Element {
  return (
    <article
      className={`flex h-full flex-col gap-4 rounded-xl border border-gray-200 bg-white p-4 md:flex-row${narrow ? ' lg:flex-col' : ''}`}
    >
      {item.imageUrl ? (
        <div
          className={`flex aspect-[3/2] w-full shrink-0 items-center justify-center overflow-hidden rounded-lg bg-white md:w-56${narrow ? ' lg:w-full' : ''}`}
        >
          <NextImage unoptimized src={item.imageUrl} alt="" width={448} height={299} className="h-full w-full object-contain" />
        </div>
      ) : null}
      {/* A long link or word breaks rather than running past the card. */}
      <div className="min-w-0 [overflow-wrap:anywhere]">
        <h3 className="text-lg font-bold text-app-fg">{item.title}</h3>
        {item.body ? <p className="mt-1 whitespace-pre-line text-sm text-app-fg">{item.body}</p> : null}
        {item.linkUrl ? (
          <a
            href={item.linkUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-2 inline-block text-sm font-semibold text-app-fg-muted hover:text-app-fg"
          >
            Learn more →
          </a>
        ) : null}
      </div>
    </article>
  );
}

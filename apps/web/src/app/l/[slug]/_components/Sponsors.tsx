import type { JSX } from 'react';
import NextImage from 'next/image';
import type { LeagueHomePromotionBlock, LeagueHomeSponsorAd } from '@baseball/shared';
import { PromoSlideshow } from './PromoSlideshow';

/**
 * "Our sponsors": the league's current sponsor ads as a grid, or one at a
 * time. Each photo is shown whole on white, never cropped; a linked ad opens
 * the sponsor's site in a new tab. Nothing without any. `narrow`: in a side
 * column from the `lg` width, where the grid is one across.
 */
export function Sponsors({
  block,
  narrow = false,
}: {
  block: LeagueHomePromotionBlock<LeagueHomeSponsorAd> | null;
  narrow?: boolean;
}): JSX.Element | null {
  if (!block || block.items.length === 0) return null;
  return (
    <section>
      <h2 className="display mb-3 text-xl font-bold">Our sponsors</h2>
      {block.display === 'slideshow' ? (
        <PromoSlideshow
          label="Sponsors"
          slides={block.items.map((item) => (
            <div key={item.id} className="mx-auto max-w-md">
              <SponsorTile item={item} />
            </div>
          ))}
        />
      ) : (
        <div className={`grid grid-cols-2 gap-3 md:grid-cols-4${narrow ? ' lg:grid-cols-1' : ''}`}>
          {block.items.map((item) => (
            <SponsorTile key={item.id} item={item} />
          ))}
        </div>
      )}
    </section>
  );
}

function SponsorTile({ item }: { item: LeagueHomeSponsorAd }): JSX.Element {
  const body = (
    <>
      {/* A Light island: sponsor photos are shown on white in every theme. */}
      <div
        data-theme="light"
        className="flex aspect-[3/2] items-center justify-center overflow-hidden rounded-lg border border-gray-200 bg-white p-2"
      >
        <NextImage
          unoptimized
          src={item.imageUrl}
          alt={item.sponsorName}
          width={600}
          height={400}
          className="h-full w-full object-contain"
        />
      </div>
      <p className="mt-1.5 text-center text-sm font-semibold text-app-fg">{item.sponsorName}</p>
    </>
  );
  if (!item.linkUrl) return <div>{body}</div>;
  return (
    <a href={item.linkUrl} target="_blank" rel="sponsored noopener noreferrer" className="block rounded-lg hover:opacity-90">
      {body}
    </a>
  );
}

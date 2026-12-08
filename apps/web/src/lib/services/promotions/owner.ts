import type { PromotionKind } from '@baseball/shared';

/**
 * Who owns an announcement or sponsor ad: a league (its league home) or an
 * organization (its home page, and optionally its league homes). The two
 * kinds live in sibling tables with the same columns, keyed by their owner.
 */
export type PromotionOwner = { kind: 'league' | 'organization'; id: string };

export type PromotionTable =
  | 'league_announcements'
  | 'league_sponsor_ads'
  | 'organization_announcements'
  | 'organization_sponsor_ads';

export function promotionTable(owner: PromotionOwner, kind: PromotionKind): PromotionTable {
  if (owner.kind === 'league') return kind === 'announcements' ? 'league_announcements' : 'league_sponsor_ads';
  return kind === 'announcements' ? 'organization_announcements' : 'organization_sponsor_ads';
}

export function ownerColumn(owner: PromotionOwner): 'league_id' | 'organization_id' {
  return owner.kind === 'league' ? 'league_id' : 'organization_id';
}

/** The table holding the owner's display columns. */
export function ownerTable(owner: PromotionOwner): 'leagues' | 'organizations' {
  return owner.kind === 'league' ? 'leagues' : 'organizations';
}

/** "league" or "organization", for messages. */
export function ownerNoun(owner: PromotionOwner): string {
  return owner.kind;
}

/** The ErrorLog area for the owner's promotion failures. */
export function promotionErrorArea(owner: PromotionOwner): 'league.promotions' | 'organization.promotions' {
  return owner.kind === 'league' ? 'league.promotions' : 'organization.promotions';
}

/** The bucket folder a kind's photos go in. */
export function mediaFolder(kind: PromotionKind): string {
  return kind === 'announcements' ? 'announcements' : 'ads';
}

/**
 * The league-media bucket prefix of the owner's photos of a kind: a league's at
 * `<leagueId>/<folder>/`, an organization's at `organizations/<id>/<folder>/`.
 */
export function mediaPrefix(owner: PromotionOwner, kind: PromotionKind): string {
  const folder = mediaFolder(kind);
  return owner.kind === 'league' ? `${owner.id}/${folder}/` : `organizations/${owner.id}/${folder}/`;
}

/** Whether a photo path is one the upload route made for this owner and kind. */
export function ownsOwnerMediaPath(owner: PromotionOwner, kind: PromotionKind, path: string): boolean {
  const prefix = mediaPrefix(owner, kind);
  return path.startsWith(prefix) && /^[A-Za-z0-9-]+\.(png|jpg|webp)$/.test(path.slice(prefix.length));
}

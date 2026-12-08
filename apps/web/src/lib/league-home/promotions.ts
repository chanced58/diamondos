import type { SupabaseClient } from '@supabase/supabase-js';
import {
  Feature,
  hasFeature,
  isPromotionCurrent,
  nextPromotionChange,
  type LeagueHomeAnnouncement,
  type LeagueHomePromotionBlock,
  type LeagueHomeSponsorAd,
} from '@baseball/shared';
import { resolveLeagueTier, resolveOrganizationTier } from '@/lib/league-tier';
import { reportError } from '@/lib/errors/report-error';

/**
 * League announcements and sponsor ads for the league home (see
 * LeagueAnnouncement / SponsorAd in CLAUDE.md): a paid feature, so the league's
 * plan must include league management, and only items current now are shown.
 */

/** Public bucket holding announcement and sponsor ad photos. */
export const LEAGUE_MEDIA_BUCKET = 'league-media';

export interface LeaguePromotionBlocks {
  announcements: LeagueHomePromotionBlock<LeagueHomeAnnouncement> | null;
  sponsorAds: LeagueHomePromotionBlock<LeagueHomeSponsorAd> | null;
  /** When a shown item next starts or ends (an open page reloads then); null when nothing changes. */
  promotionsChangeAt: string | null;
}

/** Whether the league's plan (its own or its organization's, the higher) includes the feature. */
export async function leaguePromotionsAllowed(db: SupabaseClient, leagueId: string): Promise<boolean> {
  return hasFeature(await resolveLeagueTier(db, leagueId), Feature.LEAGUE_MANAGEMENT);
}

/** Whether the organization's own plan includes league management (see resolveOrganizationTier). */
export async function organizationPromotionsAllowed(db: SupabaseClient, organizationId: string): Promise<boolean> {
  return hasFeature(await resolveOrganizationTier(db, organizationId), Feature.LEAGUE_MANAGEMENT);
}

export function leagueMediaPublicUrl(db: SupabaseClient, path: string): string {
  return db.storage.from(LEAGUE_MEDIA_BUCKET).getPublicUrl(path).data.publicUrl;
}

/** A display that shows something, or null for `hidden` (or anything unexpected). */
function shownDisplay(display: string | null | undefined): 'constant' | 'slideshow' | null {
  return display === 'constant' || display === 'slideshow' ? display : null;
}

interface AnnouncementRow {
  id: string;
  title: string;
  body: string;
  image_path: string | null;
  link_url: string | null;
  ends_at: string | null;
}

interface SponsorAdRow {
  id: string;
  sponsor_name: string;
  image_path: string;
  link_url: string | null;
  starts_at: string | null;
  ends_at: string | null;
}

async function readRows<T>(db: SupabaseClient, table: string, columns: string, leagueId: string): Promise<T[]> {
  const { data, error } = await db
    .from(table)
    .select(columns)
    .eq('league_id', leagueId)
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true });
  if (error) throw new Error(`${table} read failed: ${error.message}`);
  return (data ?? []) as T[];
}

function block<T>(display: 'constant' | 'slideshow' | null, items: T[]): LeagueHomePromotionBlock<T> | null {
  return display && items.length > 0 ? { display, items } : null;
}

/**
 * The league's current announcements and sponsor ads. A hidden display, no
 * current items or a plan without league management gives null; a failed read
 * is reported and gives null, so the league page still renders.
 */
export async function loadLeaguePromotions(
  db: SupabaseClient,
  league: { id: string; announcements_display?: string | null; sponsor_ads_display?: string | null },
  now: Date,
): Promise<LeaguePromotionBlocks> {
  const none: LeaguePromotionBlocks = { announcements: null, sponsorAds: null, promotionsChangeAt: null };
  const announcementsDisplay = shownDisplay(league.announcements_display);
  const sponsorAdsDisplay = shownDisplay(league.sponsor_ads_display);
  if (!announcementsDisplay && !sponsorAdsDisplay) return none;

  try {
    if (!(await leaguePromotionsAllowed(db, league.id))) return none;
    const [announcementRows, adRows] = await Promise.all([
      announcementsDisplay
        ? readRows<AnnouncementRow>(db, 'league_announcements', 'id, title, body, image_path, link_url, ends_at', league.id)
        : Promise.resolve([]),
      sponsorAdsDisplay
        ? readRows<SponsorAdRow>(db, 'league_sponsor_ads', 'id, sponsor_name, image_path, link_url, starts_at, ends_at', league.id)
        : Promise.resolve([]),
    ]);

    const announcements = announcementRows
      .filter((row) => isPromotionCurrent({ startsAt: null, endsAt: row.ends_at }, now))
      .map((row) => ({
        id: row.id,
        title: row.title,
        body: row.body,
        imageUrl: row.image_path ? leagueMediaPublicUrl(db, row.image_path) : null,
        linkUrl: row.link_url,
      }));
    const sponsorAds = adRows
      .filter((row) => isPromotionCurrent({ startsAt: row.starts_at, endsAt: row.ends_at }, now))
      .map((row) => ({
        id: row.id,
        sponsorName: row.sponsor_name,
        imageUrl: leagueMediaPublicUrl(db, row.image_path),
        linkUrl: row.link_url,
      }));

    const promotionsChangeAt = nextPromotionChange(
      [
        ...announcementRows.map((row) => ({ startsAt: null, endsAt: row.ends_at })),
        ...adRows.map((row) => ({ startsAt: row.starts_at, endsAt: row.ends_at })),
      ],
      now,
    );
    return {
      announcements: block(announcementsDisplay, announcements),
      sponsorAds: block(sponsorAdsDisplay, sponsorAds),
      promotionsChangeAt,
    };
  } catch (error) {
    reportError('league.promotions', error, { details: { leagueId: league.id, step: 'loadLeaguePromotions' } });
    return none;
  }
}

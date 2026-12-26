import type { SupabaseClient } from '@supabase/supabase-js';
import {
  Feature,
  isPromotionCurrent,
  nextPromotionChange,
  type LeagueHomeAnnouncement,
  type LeagueHomePromotionBlock,
  type LeagueHomeSponsorAd,
} from '@baseball/shared';
import { loadLeagueFeatures, loadOrganizationFeatures } from '@/lib/features/effective-features';
import { reportError } from '@/lib/errors/report-error';
import { ownerColumn, promotionTable, type TeamSponsorOwner } from '@/lib/services/promotions/owner';
import { teamSponsorsAllowed } from '@/lib/services/teams/team-sponsors';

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

/** Whether the league's effective features (plan, add-ons, overrides) include league management. */
export async function leaguePromotionsAllowed(db: SupabaseClient, leagueId: string): Promise<boolean> {
  return (await loadLeagueFeatures(db, leagueId)).has(Feature.LEAGUE_MANAGEMENT);
}

/** Whether the organization's effective features include league management. */
export async function organizationPromotionsAllowed(db: SupabaseClient, organizationId: string): Promise<boolean> {
  return (await loadOrganizationFeatures(db, organizationId)).has(Feature.LEAGUE_MANAGEMENT);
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

type OwnerFilter = Array<[column: string, value: unknown]>;

async function readRows<T>(db: SupabaseClient, table: string, columns: string, filters: OwnerFilter): Promise<T[]> {
  let query = db.from(table).select(columns);
  for (const [column, value] of filters) query = query.eq(column, value);
  const { data, error } = await query.order('sort_order', { ascending: true }).order('created_at', { ascending: true });
  if (error) throw new Error(`${table} read failed: ${error.message}`);
  return (data ?? []) as T[];
}

const ANNOUNCEMENT_COLUMNS = 'id, title, body, image_path, link_url, ends_at';
const SPONSOR_AD_COLUMNS = 'id, sponsor_name, image_path, link_url, starts_at, ends_at';

interface PromotionRows {
  announcements: AnnouncementRow[];
  sponsorAds: SponsorAdRow[];
}

/** An owner's rows of the kinds that show (a hidden kind is not read). */
async function readOwnerRows(
  db: SupabaseClient,
  tables: { announcements: string; sponsorAds: string },
  filters: OwnerFilter,
  shown: { announcements: boolean; sponsorAds: boolean },
): Promise<PromotionRows> {
  const [announcements, sponsorAds] = await Promise.all([
    shown.announcements ? readRows<AnnouncementRow>(db, tables.announcements, ANNOUNCEMENT_COLUMNS, filters) : Promise.resolve([]),
    shown.sponsorAds ? readRows<SponsorAdRow>(db, tables.sponsorAds, SPONSOR_AD_COLUMNS, filters) : Promise.resolve([]),
  ]);
  return { announcements, sponsorAds };
}

function block<T>(display: 'constant' | 'slideshow' | null, items: T[]): LeagueHomePromotionBlock<T> | null {
  return display && items.length > 0 ? { display, items } : null;
}

/** The current items of the rows, as blocks in the given displays, and when the next one starts or ends. */
function buildBlocks(
  db: SupabaseClient,
  displays: { announcements: 'constant' | 'slideshow' | null; sponsorAds: 'constant' | 'slideshow' | null },
  rows: PromotionRows,
  now: Date,
): LeaguePromotionBlocks {
  const announcements = rows.announcements
    .filter((row) => isPromotionCurrent({ startsAt: null, endsAt: row.ends_at }, now))
    .map((row) => ({
      id: row.id,
      title: row.title,
      body: row.body,
      imageUrl: row.image_path ? leagueMediaPublicUrl(db, row.image_path) : null,
      linkUrl: row.link_url,
    }));
  const sponsorAds = rows.sponsorAds
    .filter((row) => isPromotionCurrent({ startsAt: row.starts_at, endsAt: row.ends_at }, now))
    .map((row) => ({
      id: row.id,
      sponsorName: row.sponsor_name,
      imageUrl: leagueMediaPublicUrl(db, row.image_path),
      linkUrl: row.link_url,
    }));

  const promotionsChangeAt = nextPromotionChange(
    [
      ...rows.announcements.map((row) => ({ startsAt: null, endsAt: row.ends_at })),
      ...rows.sponsorAds.map((row) => ({ startsAt: row.starts_at, endsAt: row.ends_at })),
    ],
    now,
  );
  return {
    announcements: block(displays.announcements, announcements),
    sponsorAds: block(displays.sponsorAds, sponsorAds),
    promotionsChangeAt,
  };
}

const ORGANIZATION_TABLES = { announcements: 'organization_announcements', sponsorAds: 'organization_sponsor_ads' };

/**
 * The organization's items flagged for its league homes, of the kinds that
 * show, when the organization is a real one and its own plan allows them. A failed read is
 * reported and gives none, so the league's own items still show.
 */
async function flaggedOrganizationRows(
  db: SupabaseClient,
  leagueId: string,
  organizationId: string,
  shown: { announcements: boolean; sponsorAds: boolean },
): Promise<PromotionRows> {
  const none: PromotionRows = { announcements: [], sponsorAds: [] };
  try {
    const rows = await readOwnerRows(
      db,
      ORGANIZATION_TABLES,
      [
        ['organization_id', organizationId],
        ['show_on_league_homes', true],
      ],
      shown,
    );
    if (rows.announcements.length === 0 && rows.sponsorAds.length === 0) return none;
    // An automatic (one-league) organization has no home page and no editor, so none of its items show.
    const { data, error } = await db.from('organizations').select('auto_created').eq('id', organizationId).maybeSingle();
    if (error) throw new Error(`organizations read failed: ${error.message}`);
    if ((data as { auto_created?: boolean } | null)?.auto_created === true) return none;
    if (!(await organizationPromotionsAllowed(db, organizationId))) return none;
    return rows;
  } catch (error) {
    reportError('league.promotions', error, {
      details: { leagueId, organizationId, step: 'loadLeaguePromotions.organization' },
    });
    return none;
  }
}

/**
 * The league's current announcements and sponsor ads, with its organization's
 * items flagged for league homes first. A hidden display, no current items or
 * a league plan without league management gives null; a failed read is
 * reported and gives null, so the league page still renders.
 */
export async function loadLeaguePromotions(
  db: SupabaseClient,
  league: {
    id: string;
    organization_id?: string | null;
    announcements_display?: string | null;
    sponsor_ads_display?: string | null;
  },
  now: Date,
): Promise<LeaguePromotionBlocks> {
  const none: LeaguePromotionBlocks = { announcements: null, sponsorAds: null, promotionsChangeAt: null };
  const displays = { announcements: shownDisplay(league.announcements_display), sponsorAds: shownDisplay(league.sponsor_ads_display) };
  if (!displays.announcements && !displays.sponsorAds) return none;
  const shown = { announcements: Boolean(displays.announcements), sponsorAds: Boolean(displays.sponsorAds) };

  try {
    if (!(await leaguePromotionsAllowed(db, league.id))) return none;
    const [own, organization] = await Promise.all([
      readOwnerRows(db, { announcements: 'league_announcements', sponsorAds: 'league_sponsor_ads' }, [['league_id', league.id]], shown),
      league.organization_id
        ? flaggedOrganizationRows(db, league.id, league.organization_id, shown)
        : Promise.resolve<PromotionRows>({ announcements: [], sponsorAds: [] }),
    ]);
    return buildBlocks(
      db,
      displays,
      {
        announcements: [...organization.announcements, ...own.announcements],
        sponsorAds: [...organization.sponsorAds, ...own.sponsorAds],
      },
      now,
    );
  } catch (error) {
    reportError('league.promotions', error, { details: { leagueId: league.id, step: 'loadLeaguePromotions' } });
    return none;
  }
}

/**
 * Every current announcement and sponsor ad of an organization, for its home
 * page (flagged or not), when its own plan allows them. A failed read is
 * reported and gives null, so the page still renders.
 */
export async function loadOrganizationPromotions(
  db: SupabaseClient,
  organization: { id: string; announcements_display?: string | null; sponsor_ads_display?: string | null },
  now: Date,
): Promise<LeaguePromotionBlocks> {
  const none: LeaguePromotionBlocks = { announcements: null, sponsorAds: null, promotionsChangeAt: null };
  const displays = {
    announcements: shownDisplay(organization.announcements_display),
    sponsorAds: shownDisplay(organization.sponsor_ads_display),
  };
  if (!displays.announcements && !displays.sponsorAds) return none;
  const shown = { announcements: Boolean(displays.announcements), sponsorAds: Boolean(displays.sponsorAds) };

  try {
    if (!(await organizationPromotionsAllowed(db, organization.id))) return none;
    const rows = await readOwnerRows(db, ORGANIZATION_TABLES, [['organization_id', organization.id]], shown);
    return buildBlocks(db, displays, rows, now);
  } catch (error) {
    reportError('organization.promotions', error, {
      details: { organizationId: organization.id, step: 'loadOrganizationPromotions' },
    });
    return none;
  }
}

/**
 * A team's current sponsor ads for its team page (shown whether or not its
 * stats are), when its display shows them and its plan allows sponsors. A
 * hidden display, a plan without sponsors or no current ad gives a null block; a
 * failed read is reported and gives null, so the page still renders.
 */
export async function loadTeamSponsorAds(
  db: SupabaseClient,
  owner: TeamSponsorOwner,
  display: string | null | undefined,
  now: Date,
): Promise<{ sponsorAds: LeagueHomePromotionBlock<LeagueHomeSponsorAd> | null; promotionsChangeAt: string | null }> {
  const none = { sponsorAds: null, promotionsChangeAt: null };
  const shown = shownDisplay(display);
  if (!shown) return none;
  try {
    if (!(await teamSponsorsAllowed(db, owner)).allowed) return none;
    const sponsorAds = await readRows<SponsorAdRow>(db, promotionTable(owner, 'sponsorAds'), SPONSOR_AD_COLUMNS, [
      [ownerColumn(owner), owner.id],
    ]);
    const blocks = buildBlocks(db, { announcements: null, sponsorAds: shown }, { announcements: [], sponsorAds }, now);
    return { sponsorAds: blocks.sponsorAds, promotionsChangeAt: blocks.promotionsChangeAt };
  } catch (error) {
    reportError('team.sponsors', error, {
      details: { ownerKind: owner.kind, ownerId: owner.id, step: 'loadTeamSponsorAds' },
    });
    return none;
  }
}

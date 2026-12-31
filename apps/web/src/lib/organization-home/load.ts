import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/stateless-client';
import { organizationHomeLayout, type OrganizationHomeLayout } from '@baseball/shared';
import { reportError } from '@/lib/errors/report-error';
import { loadActiveLeagueTeamsByLeague } from '@/lib/league-home/league-teams';
import { loadOrganizationPromotions, type LeaguePromotionBlocks } from '@/lib/league-home/promotions';
import { loadOpenRegistrationBanner } from '@/lib/services/registration/open-banner';
import { visibleHomeLeagues, type OrganizationHomeLeague, type OrganizationLeagueRow } from './leagues';

/**
 * The public organization home page (/o/:slug): the organization, a button per
 * shown league, and its current announcements and sponsor ads. Read with the
 * service role. See OrganizationHome in CLAUDE.md.
 */

export interface OrganizationHomeData {
  organization: { id: string; name: string; slug: string; logoUrl: string | null; stateCode: string | null };
  /** Where each section sits. */
  layout: OrganizationHomeLayout;
  leagues: OrganizationHomeLeague[];
  announcements: LeaguePromotionBlocks['announcements'];
  sponsorAds: LeaguePromotionBlocks['sponsorAds'];
  promotionsChangeAt: LeaguePromotionBlocks['promotionsChangeAt'];
  /** Season name of the open registration period, for the Register banner; null when none. */
  registerSeasonName: string | null;
}

interface OrganizationRow {
  id: string;
  name: string;
  slug: string;
  logo_url: string | null;
  state_code: string | null;
  auto_created: boolean | null;
  announcements_display: string | null;
  sponsor_ads_display: string | null;
  home_layout: unknown;
}

/**
 * The page's data, or null for an unknown slug or an automatic (one-league)
 * organization, which has no home page. A failed organization lookup throws
 * (it is not a 404); failed league reads log and show no leagues; promotions
 * never fail the page.
 */
export async function loadOrganizationHomeData(
  db: SupabaseClient,
  slug: string,
  now: Date,
  isAuthed: boolean,
): Promise<OrganizationHomeData | null> {
  const { data, error } = await db
    .from('organizations')
    .select('id, name, slug, logo_url, state_code, auto_created, announcements_display, sponsor_ads_display, home_layout')
    .eq('slug', slug)
    .maybeSingle();
  if (error) {
    console.error(`[organization-home] organization lookup failed slug=${slug}: ${error.message}`);
    throw new Error('Failed to load organization. Please try again.');
  }
  const organization = data as OrganizationRow | null;
  if (!organization || organization.auto_created === true) return null;

  const [leaguesRead, hiddenRead, promotions, registerBanner] = await Promise.all([
    db
      .from('leagues')
      .select('id, name, slug, setup_completed_at, logo_url, current_season, visibility')
      .eq('organization_id', organization.id)
      .order('name'),
    db.from('organization_home_hidden_leagues').select('league_id').eq('organization_id', organization.id),
    loadOrganizationPromotions(db, organization, now),
    loadOpenRegistrationBanner(db, organization.id),
  ]);
  const leagueReadError = leaguesRead.error ?? hiddenRead.error;
  if (leagueReadError) {
    console.error(`[organization-home] league read failed organization=${organization.id}: ${leagueReadError.message}`);
  }
  const hiddenIds = new Set(((hiddenRead.data ?? []) as Array<{ league_id: string }>).map((row) => row.league_id));
  const leagues = leagueReadError ? [] : visibleHomeLeagues((leaguesRead.data ?? []) as OrganizationLeagueRow[], hiddenIds);
  await attachTeams(db, organization.id, leagues, isAuthed);

  return {
    organization: {
      id: organization.id,
      name: organization.name,
      slug: organization.slug,
      logoUrl: organization.logo_url,
      stateCode: organization.state_code,
    },
    layout: organizationHomeLayout(organization.home_layout),
    leagues,
    registerSeasonName: registerBanner?.seasonName ?? null,
    ...promotions,
  };
}

/**
 * Fills each league's teams: never read for a signed-in-only league when the viewer is
 * signed out. A failed read is reported and leaves every league's teams null.
 */
async function attachTeams(db: SupabaseClient, organizationId: string, leagues: OrganizationHomeLeague[], isAuthed: boolean): Promise<void> {
  const readable = leagues.filter((league) => league.visibility !== 'signed_in' || isAuthed);
  if (readable.length === 0) return;
  try {
    const byLeague = await loadActiveLeagueTeamsByLeague(db, readable.map((league) => league.id));
    for (const league of readable) {
      league.teams = (byLeague.get(league.id) ?? []).map((team) => ({ id: team.id, name: team.name }));
    }
  } catch (error) {
    reportError('organization.home', error, { details: { organizationId, step: 'loadActiveLeagueTeamsByLeague' } });
    for (const league of leagues) league.teams = null;
  }
}

export function getOrganizationHomeData(slug: string, isAuthed: boolean): Promise<OrganizationHomeData | null> {
  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  return loadOrganizationHomeData(db, slug, new Date(), isAuthed);
}

/** The name for the page title, or null when there is no page (unknown or automatic). */
export async function getOrganizationMeta(slug: string): Promise<{ name: string } | null> {
  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const { data, error } = await db.from('organizations').select('name, auto_created').eq('slug', slug).maybeSingle();
  if (error) {
    console.error(`[organization-home] meta lookup failed slug=${slug}: ${error.message}`);
    return null;
  }
  const organization = data as { name: string; auto_created: boolean | null } | null;
  if (!organization || organization.auto_created === true) return null;
  return { name: organization.name };
}

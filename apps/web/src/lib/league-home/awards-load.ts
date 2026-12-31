import 'server-only';
import { createClient } from '@/lib/supabase/stateless-client';
import { mergeWithThemeDefaults } from '@baseball/shared';
import { resolveVisibility } from './load';
import { loadLeagueAwardsPublic, type PublicLeagueAwards } from './awards-public';

export { loadLeagueAwardsPublic };
export type { PublicAwardSeasonBlock, PublicAwardWinner, PublicLeagueAwards } from './awards-public';

export type LeagueAwardsData =
  | { notFound: true }
  | { blocked: true; league: { name: string } }
  | {
      league: { name: string; slug: string; logoUrl: string | null };
      colorScheme: ReturnType<typeof mergeWithThemeDefaults>['colorScheme'];
      awards: PublicLeagueAwards;
    };

/**
 * The /l/[slug]/awards page's data. Same league lookup and visibility rule as
 * the league page; reads with the service role.
 */
export async function getLeagueAwardsData(slug: string, isAuthed: boolean): Promise<LeagueAwardsData> {
  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const { data, error } = await db
    .from('leagues')
    .select('id, name, slug, logo_url, visibility, home_theme')
    .eq('slug', slug)
    .maybeSingle();
  if (error) {
    console.error(`[league-awards] league lookup failed slug=${slug}: ${error.message}`);
    throw new Error('Failed to load league. Please try again.');
  }
  const league = data as {
    id: string;
    name: string;
    slug: string;
    logo_url: string | null;
    visibility: string;
    home_theme: unknown;
  } | null;
  if (!league) return { notFound: true };
  if (resolveVisibility(league.visibility, isAuthed) === 'blocked') return { blocked: true, league: { name: league.name } };

  const awards = await loadLeagueAwardsPublic(db, league.id, isAuthed);
  return {
    league: { name: league.name, slug: league.slug, logoUrl: league.logo_url },
    colorScheme: mergeWithThemeDefaults(league.home_theme).colorScheme,
    awards,
  };
}

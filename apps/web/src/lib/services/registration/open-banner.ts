import type { SupabaseClient } from '@supabase/supabase-js';
import { reportError } from '@/lib/errors/report-error';

/**
 * Whether the organization has a published period open right now, for the
 * "Register for <season>" banners: one light read. Errors are reported and
 * read as no banner; it never rejects.
 */
export async function loadOpenRegistrationBanner(
  db: SupabaseClient,
  organizationId: string,
): Promise<{ seasonName: string } | null> {
  try {
    const { data, error } = await db
      .from('registration_periods')
      .select('season_name, opens_at, closes_at')
      .eq('organization_id', organizationId)
      .eq('status', 'published')
      .maybeSingle();
    if (error) {
      reportError('registration.public', error.message, { details: { organizationId, step: 'banner' } });
      return null;
    }
    const period = data as { season_name: string; opens_at: string; closes_at: string } | null;
    if (!period) return null;
    const now = Date.now();
    return Date.parse(period.opens_at) <= now && now < Date.parse(period.closes_at) ? { seasonName: period.season_name } : null;
  } catch (err) {
    // The banner never takes the league or organization home down with it.
    reportError('registration.public', err, { details: { organizationId, step: 'banner' } });
    return null;
  }
}

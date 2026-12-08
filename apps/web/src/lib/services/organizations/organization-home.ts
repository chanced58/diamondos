import type { SupabaseClient } from '@supabase/supabase-js';
import { organizationIdInputSchema, setOrganizationLeagueHiddenInputSchema } from '@baseball/shared';
import { authorizeOrganizationAdmin } from './authorize';
import { AUTOMATIC_ORGANIZATION, readOrganizationAutoCreated } from './organization-promotions';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '../result';

/**
 * Which of an organization's leagues its home page (/o/:slug) shows. Leagues
 * are shown unless the organization admin (or a platform admin) hides them; a
 * league that moves to another organization is shown there again (the
 * database clears its row). See OrganizationHome in CLAUDE.md.
 */

export interface OrganizationHomeLeagueSetting {
  id: string;
  name: string;
  slug: string | null;
  setupCompleted: boolean;
  hiddenOnHome: boolean;
}

function failed<T>(action: string, organizationId: string, actorUserId: string, error: unknown): ServiceResult<T> {
  console.error(`[organization-home] ${action} failed organization=${organizationId} actor=${actorUserId}:`, error);
  return serviceError('failed', 'Something went wrong. Please try again.');
}

export async function setOrganizationLeagueHidden(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ leagueId: string; hidden: boolean }>> {
  const parsed = setOrganizationLeagueHiddenInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { organizationId, leagueId, hidden } = parsed.data;

  const access = await authorizeOrganizationAdmin(db, actorUserId, organizationId, { allowPlatformAdmin: true });
  if (!access.ok) return access;
  const automatic = await readOrganizationAutoCreated(db, organizationId);
  if ('error' in automatic) return failed('setOrganizationLeagueHidden', organizationId, actorUserId, automatic.error);
  if (automatic.autoCreated) return serviceError('conflict', AUTOMATIC_ORGANIZATION);

  const leagueRead = await db.from('leagues').select('id').eq('id', leagueId).eq('organization_id', organizationId).maybeSingle();
  if (leagueRead.error) return failed('setOrganizationLeagueHidden', organizationId, actorUserId, leagueRead.error);
  if (!leagueRead.data) return serviceError('not_found', 'League not found.');

  const write = hidden
    ? await db
        .from('organization_home_hidden_leagues')
        .upsert({ league_id: leagueId, organization_id: organizationId, hidden_by: actorUserId }, { onConflict: 'league_id' })
    : await db.from('organization_home_hidden_leagues').delete().eq('league_id', leagueId).eq('organization_id', organizationId);
  if (write.error) return failed('setOrganizationLeagueHidden', organizationId, actorUserId, write.error);
  return serviceOk({ leagueId, hidden });
}

export async function listOrganizationHomeLeagues(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ autoCreated: boolean; leagues: OrganizationHomeLeagueSetting[] }>> {
  const parsed = organizationIdInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { organizationId } = parsed.data;

  const access = await authorizeOrganizationAdmin(db, actorUserId, organizationId, { allowPlatformAdmin: true });
  if (!access.ok) return access;

  const [automatic, leaguesRead, hiddenRead] = await Promise.all([
    readOrganizationAutoCreated(db, organizationId),
    db.from('leagues').select('id, name, slug, setup_completed_at').eq('organization_id', organizationId).order('name'),
    db.from('organization_home_hidden_leagues').select('league_id, organization_id').eq('organization_id', organizationId),
  ]);
  if ('error' in automatic) return failed('listOrganizationHomeLeagues', organizationId, actorUserId, automatic.error);
  const readError = leaguesRead.error ?? hiddenRead.error;
  if (readError) return failed('listOrganizationHomeLeagues', organizationId, actorUserId, readError);

  const hiddenIds = new Set(
    ((hiddenRead.data ?? []) as Array<{ league_id: string; organization_id: string }>)
      .filter((row) => row.organization_id === organizationId)
      .map((row) => row.league_id),
  );
  const leagues = ((leaguesRead.data ?? []) as Array<{ id: string; name: string; slug: string | null; setup_completed_at: string | null }>)
    .map((league) => ({
      id: league.id,
      name: league.name,
      slug: league.slug,
      setupCompleted: league.setup_completed_at !== null,
      hiddenOnHome: hiddenIds.has(league.id),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return serviceOk({ autoCreated: automatic.autoCreated, leagues });
}

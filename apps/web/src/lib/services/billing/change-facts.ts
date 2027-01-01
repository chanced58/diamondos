import type { SupabaseClient } from '@supabase/supabase-js';
import { getLeagueForTeam } from '@baseball/database';
import { STAFF_LIMIT, Feature, type BillingOwnerType, type ChangeFacts } from '@baseball/shared';
import { reportError } from '@/lib/errors/report-error';
import { IN_CHUNK_SIZE, inChunks } from '../chunked-in';
import { isStaffRole } from '../members/staff-limit';
import { readByIds } from '../plan-features/entity-features';
import { enabledFeatures, type LeagueFeatures } from './kept-features';

/** The ErrorLog area of everything the review step can't work out. */
export const REVIEW_ERROR_AREA = 'billing.review';

/** The teams that lose a feature. */
export type TeamsLosing = (feature: Feature) => string[];

/**
 * The numbers in the loss lines, read only for the features being lost and only
 * over the teams losing them. A count that fails is left out, so its line reads
 * without a number, and is reported.
 */
export async function loadChangeFacts(
  db: SupabaseClient,
  actorUserId: string,
  ownerType: BillingOwnerType,
  teamsLosing: TeamsLosing,
): Promise<ChangeFacts> {
  const factFor = async <T>(feature: Feature, read: (teamIds: string[]) => Promise<T>): Promise<T | undefined> => {
    const teamIds = teamsLosing(feature);
    if (teamIds.length === 0) return undefined;
    try {
      return await read(teamIds);
    } catch (error) {
      reportError(REVIEW_ERROR_AREA, error, { userId: actorUserId, details: { feature, teams: teamIds.length } });
      return undefined;
    }
  };

  const [staffCounts, documents, announcements, topicChannels] = await Promise.all([
    factFor(Feature.UNLIMITED_STAFF, (teamIds) => countStaffByTeam(db, teamIds)),
    factFor(Feature.PLAYER_DOCUMENTS, (teamIds) => countPlayerDocuments(db, teamIds)),
    factFor(Feature.ANNOUNCEMENT_CHANNELS, (teamIds) => countAnnouncements(db, teamIds)),
    factFor(Feature.TOPIC_CHANNELS, (teamIds) => countTopicChannels(db, teamIds)),
  ]);

  const staff =
    ownerType === 'team'
      ? { staff: staffCounts?.[0] }
      : { teamsAtStaffLimit: staffCounts?.filter((count) => count >= STAFF_LIMIT).length };
  return { ...staff, documents, announcements, topicChannels };
}

/**
 * Each team's coaching staff, by the rule that refuses staff over the limit
 * (`refuseStaffOverLimit`): active members who aren't players or parents, plus
 * pending invitations in those roles, except one to such a member's own email.
 */
async function countStaffByTeam(db: SupabaseClient, teamIds: readonly string[]): Promise<number[]> {
  const [members, invitations] = await Promise.all([
    readByIds<{ team_id: string; user_id: string; role: string }>(teamIds, (chunk, from, to) =>
      db
        .from('team_members')
        .select('team_id, user_id, role')
        .in('team_id', chunk)
        .eq('is_active', true)
        .order('id')
        .range(from, to),
    ),
    readByIds<{ team_id: string; email: string; role: string }>(teamIds, (chunk, from, to) =>
      db
        .from('team_invitations')
        .select('team_id, email, role')
        .in('team_id', chunk)
        .eq('status', 'pending')
        .order('id')
        .range(from, to),
    ),
  ]);
  const staff = members.filter((member) => isStaffRole(member.role));
  const pending = invitations.filter((invitation) => isStaffRole(invitation.role));

  const teamsWithPending = new Set(pending.map((invitation) => invitation.team_id));
  const emails = await readEmails(
    db,
    staff.filter((member) => teamsWithPending.has(member.team_id)).map((member) => member.user_id),
  );

  return teamIds.map((teamId) => {
    const teamStaff = staff.filter((member) => member.team_id === teamId);
    const staffEmails = new Set(teamStaff.map((member) => emails.get(member.user_id)));
    const invited = pending.filter(
      (invitation) => invitation.team_id === teamId && !staffEmails.has(invitation.email.toLowerCase()),
    );
    return teamStaff.length + invited.length;
  });
}

async function readEmails(db: SupabaseClient, userIds: readonly string[]): Promise<Map<string, string>> {
  const profiles = await readByIds<{ id: string; email: string | null }>(userIds, (chunk, from, to) =>
    db.from('user_profiles').select('id, email').in('id', chunk).order('id').range(from, to),
  );
  return new Map(profiles.flatMap((profile) => (profile.email ? [[profile.id, profile.email.toLowerCase()] as const] : [])));
}

type CountResult = PromiseLike<{ count: number | null; error: unknown }>;

/** A head count per chunk of teams, added up. An answer with no count is an error, never zero. */
async function sumCounts(teamIds: readonly string[], countChunk: (chunk: string[]) => CountResult): Promise<number> {
  const counts = await inChunks(teamIds, IN_CHUNK_SIZE, async (chunk) => {
    const { count, error } = await countChunk(chunk);
    if (error) throw error;
    if (typeof count !== 'number') throw new Error('The count came back empty.');
    return [count];
  });
  return counts.reduce((sum, count) => sum + count, 0);
}

function countPlayerDocuments(db: SupabaseClient, teamIds: readonly string[]): Promise<number> {
  return sumCounts(teamIds, (chunk) =>
    db.from('player_documents').select('id', { count: 'exact', head: true }).in('team_id', chunk),
  );
}

/** Messages still in the teams' announcement channels. */
function countAnnouncements(db: SupabaseClient, teamIds: readonly string[]): Promise<number> {
  return sumCounts(teamIds, (chunk) =>
    db
      .from('messages')
      .select('id, channels!inner(team_id, channel_type)', { count: 'exact', head: true })
      .in('channels.team_id', chunk)
      .eq('channels.channel_type', 'announcement')
      .is('deleted_at', null),
  );
}

function countTopicChannels(db: SupabaseClient, teamIds: readonly string[]): Promise<number> {
  return sumCounts(teamIds, (chunk) =>
    db.from('channels').select('id', { count: 'exact', head: true }).in('team_id', chunk).eq('channel_type', 'topic'),
  );
}

/** An automatic (one-league) organization has no home page of its own (`loadOrganizationHomeData`). Throws when it can't be read. */
export async function hasOrganizationHomePage(db: SupabaseClient, organizationId: string): Promise<boolean> {
  const { data, error } = await db.from('organizations').select('auto_created').eq('id', organizationId).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('The organization is gone.');
  return (data as { auto_created: boolean | null }).auto_created !== true;
}

const NO_LEAGUE_FEATURES = "The league's features came back empty.";

/**
 * What a team's leagues decide. Where its links to its league follow its own
 * league management; undefined when it is in no league, so there are none. The
 * phone app's League row needs the team's own (`useCan` on More); the web
 * menu's links show on the team's or its league's (`canShowLeagueNav`), for the
 * same league as here. And whether its custom branding decides its sponsors:
 * the league management of any league it is in shows them too
 * (`planIncludesSponsors`). Throws when it can't be read.
 */
export async function loadTeamLeagueFacts(
  db: SupabaseClient,
  teamId: string,
  leagueIds: readonly string[],
): Promise<Pick<ChangeFacts, 'leagueLinks' | 'brandingSponsors'>> {
  const league = await getLeagueForTeam(db, teamId);
  if (!league) return { brandingSponsors: 'once_in_a_league' };
  const ids = [...new Set([league.id, ...leagueIds])];
  const features = await enabledFeatures(db, 'league', ids);
  if (ids.some((id) => !features.has(id))) throw new Error(NO_LEAGUE_FEATURES);
  const managed = ids.filter((id) => features.get(id)?.has(Feature.LEAGUE_MANAGEMENT));
  return {
    leagueLinks: managed.includes(league.id) ? 'phone' : 'web_and_phone',
    brandingSponsors: managed.length > 0 ? undefined : 'team',
  };
}

/**
 * How many of the teams whose custom branding changes have their sponsors
 * change with it: those in a league, with no league management in any league
 * they are in, before or after, leagues of other organizations included
 * (`planIncludesSponsors`). Elsewhere league management keeps the sponsors, or
 * its own line tells the change. The teams are all in the organization's
 * leagues, so nothing is read when every one of those has league management.
 * Throws when it can't be read.
 */
export async function countBrandingSponsorTeams(
  db: SupabaseClient,
  teamIds: readonly string[],
  organizationLeagues: LeagueFeatures,
  gainsLeagueManagement: ReadonlySet<string>,
): Promise<number> {
  const isManaged = (leagues: LeagueFeatures, id: string): boolean => {
    const features = leagues.get(id);
    if (!features) throw new Error(NO_LEAGUE_FEATURES);
    return features.has(Feature.LEAGUE_MANAGEMENT) || gainsLeagueManagement.has(id);
  };
  const organizationLeagueIds = [...organizationLeagues.keys()];
  if (teamIds.length === 0 || organizationLeagueIds.every((id) => isManaged(organizationLeagues, id))) return 0;

  const memberships = await readByIds<{ team_id: string; league_id: string }>(teamIds, (chunk, from, to) =>
    db
      .from('league_members')
      .select('team_id, league_id')
      .in('team_id', chunk)
      .eq('is_active', true)
      .order('id')
      .range(from, to),
  );
  const otherLeagueIds = [...new Set(memberships.map((row) => row.league_id))].filter((id) => !organizationLeagues.has(id));
  const otherLeagues = otherLeagueIds.length > 0 ? await enabledFeatures(db, 'league', otherLeagueIds) : new Map();
  const leagues: LeagueFeatures = new Map([...organizationLeagues, ...otherLeagues]);

  const inLeague = new Set(memberships.map((row) => row.team_id));
  const managed = new Set(memberships.filter((row) => isManaged(leagues, row.league_id)).map((row) => row.team_id));
  return [...inLeague].filter((id) => !managed.has(id)).length;
}

import type { SupabaseClient } from '@supabase/supabase-js';
import { FREE_STAFF_LIMIT, Feature, type BillingOwnerType, type ChangeFacts } from '@baseball/shared';
import { reportError } from '@/lib/errors/report-error';
import { IN_CHUNK_SIZE, inChunks } from '../chunked-in';
import { isStaffRole } from '../members/staff-limit';
import { readAll, readByIds, readPlanRecords } from '../plan-features/entity-features';

/** The ErrorLog area of everything the review step can't work out. */
export const REVIEW_ERROR_AREA = 'billing.review';

const COUNTING_STATUSES = ['active', 'trial'];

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
      : { teamsAtStaffLimit: staffCounts?.filter((count) => count >= FREE_STAFF_LIMIT).length };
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

/**
 * How long players keep Player Pro once the owner's plan stops covering them:
 * `player_pro_grace_days` of the record behind the plan. A one-league
 * organization's plan is stored on its league, so that record counts too, and
 * the longest grace of the records with the add-on wins, as it does when grace
 * is stamped. Throws when it can't be read: players must not be told a guess.
 */
export async function loadGraceDays(
  db: SupabaseClient,
  owner: { type: BillingOwnerType; id: string },
): Promise<number> {
  const records = await readPlanRecords(
    db,
    owner.type === 'team' ? { team: [owner.id] } : { organization: [owner.id], league: await onlyLeague(db, owner.id) },
    COUNTING_STATUSES,
    'entity_type, team_id, league_id, organization_id, tier, status, includes_player_pro, player_pro_grace_days',
  );
  const all = [...records.values()].flat() as Array<{ includes_player_pro?: boolean; player_pro_grace_days?: number | null }>;
  const covering = all.filter((record) => record.includes_player_pro);
  const days = (covering.length > 0 ? covering : all).flatMap((record) => record.player_pro_grace_days ?? []);
  if (days.length === 0) throw new Error('No plan record gives a Player Pro grace period.');
  return Math.max(...days);
}

/** The organization's league when it has exactly one, else none. */
async function onlyLeague(db: SupabaseClient, organizationId: string): Promise<string[]> {
  const leagues = await readAll<{ id: string }>((from, to) =>
    db.from('leagues').select('id').eq('organization_id', organizationId).order('id').range(from, to),
  );
  return leagues.length === 1 ? [leagues[0].id] : [];
}

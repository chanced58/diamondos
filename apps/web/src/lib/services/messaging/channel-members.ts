import type { SupabaseClient } from '@supabase/supabase-js';
import {
  addChannelMembersInputSchema,
  channelCandidatesInputSchema,
  channelIdInputSchema,
  isCoachRole,
  isHeadCoachOrAdRole,
  removeChannelMemberInputSchema,
  updateChannelInputSchema,
  type ChannelCandidatesResponse,
  type ManagedChannelMember,
  type ChannelMembership,
  type ChannelMembersResponse,
  type ChannelPerson,
} from '@baseball/shared';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '../result';
import { concurrentWriteRefusal } from '../write-conflict';

/**
 * Who is in an announcement or topic channel, and its settings, shared by the
 * web server actions and the mobile `/api/m/v1` routes. This decides who may
 * change a channel, and says why not; the database functions it calls check
 * the coach again as they write, and hold the rules about the channel itself
 * (`20270101000001`).
 */

const NO_DIRECT = "Direct messages don't have a member list.";

export interface ManagedChannel {
  id: string;
  team_id: string;
  channel_type: 'announcement' | 'topic' | 'direct';
  name: string | null;
  description: string | null;
  membership: ChannelMembership;
}

/** The actor's standing on a team, telling "no" from "couldn't be read". */
export async function loadStanding(
  db: SupabaseClient,
  actorUserId: string,
  teamId: string,
): Promise<{ error: { message?: string } } | { error: null; isAdmin: boolean; role: string | null }> {
  const [profile, seat] = await Promise.all([
    db.from('user_profiles').select('is_platform_admin').eq('id', actorUserId).maybeSingle(),
    db.from('team_members').select('role').eq('team_id', teamId).eq('user_id', actorUserId).eq('is_active', true).maybeSingle(),
  ]);
  const error = profile.error ?? seat.error;
  if (error) return { error };
  return { error: null, isAdmin: profile.data?.is_platform_admin === true, role: (seat.data?.role as string | undefined) ?? null };
}

/**
 * Who changes or deletes a channel: a coach of its team who is in it, or a
 * platform admin. A coach taken out of a channel, like anyone off the team,
 * learns nothing about it.
 */
export async function authorizeChannelManager(
  db: SupabaseClient,
  actorUserId: string,
  channelId: string,
): Promise<ServiceResult<ManagedChannel>> {
  const { data: channel, error } = await db
    .from('channels')
    .select('id, team_id, channel_type, name, description, membership')
    .eq('id', channelId)
    .maybeSingle();
  if (error) return failed('authorizeChannelManager', channelId, actorUserId, error);
  if (!channel) return serviceError('not_found', 'Channel not found.');

  const [standing, membership] = await Promise.all([
    loadStanding(db, actorUserId, channel.team_id as string),
    db.from('channel_members').select('user_id').eq('channel_id', channelId).eq('user_id', actorUserId).maybeSingle(),
  ]);
  if (standing.error) return failed('authorizeChannelManager', channelId, actorUserId, standing.error);
  if (membership.error) return failed('authorizeChannelManager', channelId, actorUserId, membership.error);

  if (!standing.isAdmin) {
    if (!standing.role || !membership.data) return serviceError('not_found', 'Channel not found.');
    if (!isCoachRole(standing.role)) return serviceError('forbidden', 'Only coaches can manage channels.');
  }
  return serviceOk(channel as ManagedChannel);
}

async function authorizeMemberList(db: SupabaseClient, actorUserId: string, channelId: string): Promise<ServiceResult<ManagedChannel>> {
  const channel = await authorizeChannelManager(db, actorUserId, channelId);
  if (channel.ok && channel.data.channel_type === 'direct') return serviceError('conflict', NO_DIRECT);
  return channel;
}

export async function loadChannelMembers(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<ChannelMembersResponse>> {
  const parsed = channelIdInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { channelId } = parsed.data;

  const authorized = await authorizeMemberList(db, actorUserId, channelId);
  if (!authorized.ok) return authorized;
  const channel = authorized.data;

  const [memberRows, seats] = await Promise.all([
    db.from('channel_members').select('user_id, user_profiles(first_name, last_name, is_platform_admin)').eq('channel_id', channelId),
    loadSeats(db, channel.team_id),
  ]);
  if (memberRows.error) return failed('loadChannelMembers', channelId, actorUserId, memberRows.error);
  if (seats.error) return failed('loadChannelMembers', channelId, actorUserId, seats.error);

  const roles = new Map(seats.seats.map((seat) => [seat.user_id, seat.role]));
  // user_profiles is many-to-one, so an object at runtime; PostgREST's inferred type says array.
  const rows = (memberRows.data ?? []) as unknown as {
    user_id: string;
    user_profiles: { first_name: string | null; last_name: string | null; is_platform_admin: boolean } | null;
  }[];
  const members: ManagedChannelMember[] = rows
    .map((row) => {
      const role = roles.get(row.user_id) ?? null;
      const isPlatformAdmin = row.user_profiles?.is_platform_admin === true;
      return {
        userId: row.user_id,
        firstName: row.user_profiles?.first_name ?? 'Unknown',
        lastName: row.user_profiles?.last_name ?? '',
        role,
        isPlatformAdmin,
        canRemove: !isPlatformAdmin && !isHeadCoachOrAdRole(role),
      };
    })
    .sort(byName);

  const inChannel = new Set(rows.map((row) => row.user_id));
  const people = await namePeople(db, seats.seats.filter((seat) => !inChannel.has(seat.user_id)));
  if (people.error) return failed('loadChannelMembers', channelId, actorUserId, people.error);

  return serviceOk({
    channelId,
    teamId: channel.team_id,
    channelType: channel.channel_type as 'announcement' | 'topic',
    name: channel.name ?? 'Channel',
    description: channel.description ?? null,
    membership: channel.membership,
    members,
    candidates: people.people,
  });
}

/** The people a coach picks from for a new channel. */
export async function listChannelCandidates(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<ChannelCandidatesResponse>> {
  const parsed = channelCandidatesInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { teamId } = parsed.data;

  const standing = await loadStanding(db, actorUserId, teamId);
  if (standing.error) return failed('listChannelCandidates', teamId, actorUserId, standing.error);
  if (!standing.isAdmin) {
    if (!standing.role) return serviceError('not_found', 'Team not found.');
    if (!isCoachRole(standing.role)) return serviceError('forbidden', 'Only coaches can manage channels.');
  }

  const seats = await loadSeats(db, teamId);
  if (seats.error) return failed('listChannelCandidates', teamId, actorUserId, seats.error);
  const people = await namePeople(db, seats.seats.filter((seat) => seat.user_id !== actorUserId));
  if (people.error) return failed('listChannelCandidates', teamId, actorUserId, people.error);
  return serviceOk({ teamId, people: people.people });
}

/** Adds active team members; someone already in the channel is left as they are. */
export async function addChannelMembers(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ channelId: string }>> {
  const parsed = addChannelMembersInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { channelId, userIds } = parsed.data;

  const authorized = await authorizeMemberList(db, actorUserId, channelId);
  if (!authorized.ok) return authorized;

  const { error } = await db.rpc('add_channel_members', { p_channel_id: channelId, p_user_ids: userIds, p_actor: actorUserId });
  if (error) return channelWriteRefusal(error) ?? failed('addChannelMembers', channelId, actorUserId, error);
  return serviceOk({ channelId });
}

export async function removeChannelMember(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ channelId: string }>> {
  const parsed = removeChannelMemberInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { channelId, userId } = parsed.data;

  const authorized = await authorizeMemberList(db, actorUserId, channelId);
  if (!authorized.ok) return authorized;

  const { error } = await db.rpc('remove_channel_member', { p_channel_id: channelId, p_user_id: userId, p_actor: actorUserId });
  if (error) return channelWriteRefusal(error) ?? failed('removeChannelMember', channelId, actorUserId, error);
  return serviceOk({ channelId });
}

/** Changes a channel's name, description or who joins it: only the fields sent. */
export async function updateChannel(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ channelId: string }>> {
  const parsed = updateChannelInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { channelId, ...fields } = parsed.data;

  const authorized = await authorizeMemberList(db, actorUserId, channelId);
  if (!authorized.ok) return authorized;

  const changes = Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
  const { error } = await db.rpc('update_channel_settings', { p_channel_id: channelId, p_changes: changes, p_actor: actorUserId });
  if (error) return channelWriteRefusal(error) ?? failed('updateChannel', channelId, actorUserId, error);
  return serviceOk({ channelId });
}

/** What a channel function's refusal means to the coach; null for a real failure. */
export function channelWriteRefusal<T = never>(error: { hint?: string | null }): ServiceResult<T> | null {
  switch (error.hint) {
    case 'channel_not_found':
      return serviceError('not_found', 'Channel not found.');
    // The coach was demoted, or taken out of the channel, since the check here.
    case 'channel_not_manageable':
      return serviceError('forbidden', 'Only coaches in this channel can change it.');
    case 'channel_is_direct':
      return serviceError('conflict', NO_DIRECT);
    case 'member_not_on_team':
      return serviceError('conflict', 'Only active members of the team can be added.');
    case 'member_always_included':
      return serviceError('conflict', 'Head coaches and athletic directors are always included.');
    default:
      return concurrentWriteRefusal(error);
  }
}

type Seat = { user_id: string; role: string };

async function loadSeats(db: SupabaseClient, teamId: string) {
  const { data, error } = await db.from('team_members').select('user_id, role').eq('team_id', teamId).eq('is_active', true);
  return { seats: (data ?? []) as Seat[], error };
}

/** Seats as people with names, by last name; someone with no profile can't be named, so is left out. */
async function namePeople(db: SupabaseClient, seats: Seat[]): Promise<{ people: ChannelPerson[]; error: { message?: string } | null }> {
  if (seats.length === 0) return { people: [], error: null };
  const { data, error } = await db.from('user_profiles').select('id, first_name, last_name').in('id', seats.map((seat) => seat.user_id));
  if (error) return { people: [], error };
  const names = new Map((data ?? []).map((profile) => [profile.id as string, profile]));
  const people = seats.flatMap((seat) => {
    const name = names.get(seat.user_id);
    if (!name) return [];
    return [{
      userId: seat.user_id,
      firstName: (name.first_name as string | null) ?? '',
      lastName: (name.last_name as string | null) ?? '',
      role: seat.role,
    }];
  });
  return { people: people.sort(byName), error: null };
}

function byName(a: ChannelPerson, b: ChannelPerson): number {
  return a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName);
}

function failed<T = never>(service: string, id: string, actorUserId: string, error: { message?: string }): ServiceResult<T> {
  console.error(`[${service}] id=${id} actor=${actorUserId} failed:`, error);
  return serviceError('failed', 'Something went wrong. Please try again.');
}

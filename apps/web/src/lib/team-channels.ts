import { type SupabaseClient } from '@supabase/supabase-js';

/**
 * Brings a team member's channels in line with their seat. The database holds
 * the rules (`sync_team_channel_membership`), and a trigger on `team_members`
 * already runs it, so this only repairs: someone a coach took out of a channel
 * stays out.
 */
export async function addToTeamChannels(supabase: SupabaseClient, teamId: string, userId: string): Promise<void> {
  const { error } = await supabase.rpc('sync_team_channel_membership', { p_team_id: teamId, p_user_id: userId });
  if (error) console.error(`[team-channels] sync failed team=${teamId} user=${userId}:`, error);
}

/**
 * A platform admin has no seat for the sync to follow, so opening a team's
 * messages adds them to all of its channels but direct ones.
 */
export async function addPlatformAdminToTeamChannels(supabase: SupabaseClient, teamId: string, userId: string): Promise<void> {
  const { data: channels } = await supabase.from('channels').select('id').eq('team_id', teamId).neq('channel_type', 'direct');
  if (!channels || channels.length === 0) return;

  await supabase.from('channel_members').upsert(
    channels.map((channel: { id: string }) => ({ channel_id: channel.id, user_id: userId, can_post: true })),
    { onConflict: 'channel_id,user_id' },
  );
}

import type { SupabaseClient } from '@supabase/supabase-js';
import type { TeamAlertProblem } from '@baseball/shared';
import { reportError } from '@/lib/errors/report-error';

/**
 * Posts an alert message to the team's announcement channel: its oldest for the
 * whole team. Never one for chosen people: most of the team would miss it, and
 * the sender may not be in it. Called when a coach opts in to "Notify team".
 * Best-effort: the event is already saved, so a failure is reported, not
 * thrown. Answers why the team wasn't notified, for the coach to be told, or
 * null when it was.
 */
export async function postEventAlert(
  db: SupabaseClient,
  teamId: string,
  senderId: string,
  body: string,
): Promise<TeamAlertProblem | null> {
  const { data: channels, error } = await db
    .from('channels')
    .select('id, membership')
    .eq('team_id', teamId)
    .eq('channel_type', 'announcement')
    .order('created_at');
  if (error) {
    reportError('messages.alert', error, { teamId, userId: senderId });
    return 'failed';
  }

  if (!channels || channels.length === 0) return 'no_team_channel';
  const channel = channels.find((c) => c.membership === 'everyone');
  if (!channel) {
    reportError('messages.alert', new Error('Team alert not sent: no announcement channel is for the whole team'), { teamId, userId: senderId });
    return 'no_team_channel';
  }

  const { error: insertError } = await db.from('messages').insert({
    channel_id: channel.id,
    sender_id: senderId,
    body,
  });
  if (insertError) {
    reportError('messages.alert', insertError, { teamId, userId: senderId });
    return 'failed';
  }
  return (await reachesSomeone(db, teamId, channel.id as string, senderId)) ? null : 'no_recipients';
}

/**
 * Whether a post in the channel notifies anyone: someone in it, other than the
 * sender, active on the team (the rule of the `message-notifications` function).
 * The post is already up, so a failed read is reported and counts as reached.
 */
async function reachesSomeone(db: SupabaseClient, teamId: string, channelId: string, senderId: string): Promise<boolean> {
  const { data: members, error } = await db.from('channel_members').select('user_id').eq('channel_id', channelId);
  if (error) {
    reportError('messages.alert', error, { teamId, userId: senderId });
    return true;
  }
  const others = (members ?? []).map((member) => member.user_id as string).filter((id) => id !== senderId);
  if (others.length === 0) return false;

  const { data: active, error: activeError } = await db
    .from('team_members')
    .select('user_id')
    .eq('team_id', teamId)
    .eq('is_active', true)
    .in('user_id', others)
    .limit(1);
  if (activeError) {
    reportError('messages.alert', activeError, { teamId, userId: senderId });
    return true;
  }
  return (active ?? []).length > 0;
}

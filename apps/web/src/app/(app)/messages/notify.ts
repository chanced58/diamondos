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
  return null;
}

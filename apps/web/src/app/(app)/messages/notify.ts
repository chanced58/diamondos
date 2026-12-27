import type { SupabaseClient } from '@supabase/supabase-js';
import { reportError } from '@/lib/errors/report-error';

/**
 * Posts an alert message to the team's announcement channel: its oldest for the
 * whole team. Never one for chosen people: most of the team would miss it, and
 * the sender may not be in it. A team with only those is reported. Called when a coach opts in to "Notify team".
 * Best-effort: the event is already saved, so a failure is reported, not
 * thrown. Does nothing if no announcement channel exists yet.
 */
export async function postEventAlert(
  db: SupabaseClient,
  teamId: string,
  senderId: string,
  body: string,
) {
  const { data: channels, error } = await db
    .from('channels')
    .select('id, membership')
    .eq('team_id', teamId)
    .eq('channel_type', 'announcement')
    .order('created_at');
  if (error) {
    reportError('messages.alert', error, { teamId, userId: senderId });
    return;
  }

  if (!channels || channels.length === 0) return;
  const channel = channels.find((c) => c.membership === 'everyone');
  if (!channel) {
    reportError('messages.alert', new Error('Team alert not sent: no announcement channel is for the whole team'), { teamId, userId: senderId });
    return;
  }

  const { error: insertError } = await db.from('messages').insert({
    channel_id: channel.id,
    sender_id: senderId,
    body,
  });
  if (insertError) reportError('messages.alert', insertError, { teamId, userId: senderId });
}

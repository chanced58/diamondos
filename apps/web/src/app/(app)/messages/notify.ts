import type { SupabaseClient } from '@supabase/supabase-js';
import { reportError } from '@/lib/errors/report-error';

/**
 * Posts an alert message to the team's announcement channel: its oldest for the
 * whole team, or its oldest when every one is for chosen people. Called when a coach opts in to "Notify team".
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

  const channel = channels?.find((c) => c.membership === 'everyone') ?? channels?.[0];
  if (!channel) return;

  const { error: insertError } = await db.from('messages').insert({
    channel_id: channel.id,
    sender_id: senderId,
    body,
  });
  if (insertError) reportError('messages.alert', insertError, { teamId, userId: senderId });
}

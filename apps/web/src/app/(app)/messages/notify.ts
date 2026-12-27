import type { SupabaseClient } from '@supabase/supabase-js';
import { Feature, type TeamAlertProblem } from '@baseball/shared';
import { reportError } from '@/lib/errors/report-error';
import { loadFeaturesWithTier } from '@/lib/features/effective-features';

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
  const [problem, planHasAnnouncements] = await Promise.all([
    post(db, teamId, senderId, body),
    readsAnnouncements(db, teamId, senderId),
  ]);
  // Without announcements on the plan the channel is hidden: the post waits
  // there for an upgrade, and the plan is why no one was told.
  if (planHasAnnouncements === false) return 'plan';
  return problem ?? (planHasAnnouncements === null ? 'unconfirmed' : null);
}

/**
 * Whether the team's plan shows it announcements; null when that couldn't be
 * read (a null tier is a guess made after a failed read, already reported).
 * Never throws: the change is saved, and unknown must not read as notified.
 */
async function readsAnnouncements(db: SupabaseClient, teamId: string, senderId: string): Promise<boolean | null> {
  try {
    const plan = (await loadFeaturesWithTier(db, 'team', [teamId])).get(teamId);
    return plan && plan.tier !== null ? plan.features.has(Feature.ANNOUNCEMENT_CHANNELS) : null;
  } catch (error) {
    reportError('messages.alert', error, { teamId, userId: senderId });
    return null;
  }
}

async function post(db: SupabaseClient, teamId: string, senderId: string, body: string): Promise<TeamAlertProblem | null> {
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
  const reached = await reachesSomeone(db, teamId, channel.id as string, senderId);
  if (reached === null) return 'unconfirmed';
  return reached ? null : 'no_recipients';
}

/**
 * Whether a post in the channel notifies anyone: someone in it, other than the
 * sender, active on the team (the rule of the `message-notifications` function).
 * Null when that can't be read, which is reported.
 */
async function reachesSomeone(db: SupabaseClient, teamId: string, channelId: string, senderId: string): Promise<boolean | null> {
  const { data: members, error } = await db.from('channel_members').select('user_id').eq('channel_id', channelId);
  if (error) {
    reportError('messages.alert', error, { teamId, userId: senderId });
    return null;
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
    return null;
  }
  return (active ?? []).length > 0;
}

/**
 * What message-notifications does with one call from the database, apart from
 * the HTTP and client setup in index.ts so it can be tested. Kept free of
 * esm.sh imports: `deno test` can't type-check their SupabaseClient.
 */
import { teamHasFeature, type FeatureClient } from '../_shared/resolve-features.ts';

/** A message older than this (a phone's offline queue sent later) is no news. */
const MAX_MESSAGE_AGE_MS = 6 * 3600 * 1000;
const MAX_TEXT_LENGTH = 150;

/** The plan feature each kind of channel needs. Topic channels send no push. */
const CHANNEL_FEATURES: Record<string, string> = {
  announcement: 'announcement_channels',
  direct: 'direct_messages',
};

type DbResult = { data: unknown; error: { message?: string } | null };

interface Query extends PromiseLike<DbResult> {
  select(columns: string): Query;
  eq(column: string, value: unknown): Query;
  maybeSingle(): PromiseLike<DbResult>;
}

/** The parts of the service-role client the handler uses. */
export interface MessageClient {
  from(table: string): Query;
}

export interface PushRequest {
  userIds: string[];
  title: string;
  body: string;
  data: Record<string, unknown>;
}

/** What push-notifications answered: how many phones Expo took it for, and how many it refused. */
export interface PushOutcome {
  error: unknown;
  sent?: number;
  failed?: number;
}

export interface MessageDeps {
  db: MessageClient;
  sendPush(request: PushRequest): Promise<PushOutcome>;
  reportError(error: unknown, details: Record<string, unknown>): Promise<void>;
  nowMs: number;
}

export interface HandlerResult {
  status: number;
  body: Record<string, unknown>;
}

interface MessageRow {
  sender_id: string;
  body: string;
  created_at: string;
  /** When a message queued offline was written; null when it was sent at once. */
  composed_at: string | null;
  deleted_at: string | null;
  channels: { id: string; team_id: string; channel_type: string; teams: { name: string } | null };
}

const skipped = (reason: string): HandlerResult => ({ status: 200, body: { sent: false, reason } });

/** Pushes one new announcement or direct message to the others in its channel. */
export async function handleMessageCall(body: unknown, deps: MessageDeps): Promise<HandlerResult> {
  const messageId = (body as { messageId?: unknown } | null)?.messageId;
  if (typeof messageId !== 'string' || !messageId) return { status: 400, body: { error: 'Missing messageId' } };

  const { db } = deps;
  const failed = async (error: unknown, step: string): Promise<HandlerResult> => {
    await deps.reportError(error, { step, messageId });
    return { status: 500, body: { error: `Failed at ${step}` } };
  };

  const { data, error } = await db
    .from('messages')
    .select('sender_id, body, created_at, composed_at, deleted_at, channels(id, team_id, channel_type, teams(name))')
    .eq('id', messageId)
    .maybeSingle();
  if (error) return failed(error, 'fetch_message');
  const message = data as MessageRow | null;
  if (!message || message.deleted_at) return skipped('gone');

  const channel = message.channels;
  const channelFeature = CHANNEL_FEATURES[channel.channel_type];
  if (!channelFeature) return skipped('channel_type');
  if (deps.nowMs - Date.parse(message.composed_at ?? message.created_at) > MAX_MESSAGE_AGE_MS) return skipped('old');

  for (const feature of ['push_notifications', channelFeature]) {
    const enabled = await teamHasFeature(db as unknown as FeatureClient, channel.team_id, feature, (featureError) =>
      deps.reportError(featureError, { step: 'resolve_features', messageId, teamId: channel.team_id }));
    if (!enabled) return skipped('plan');
  }

  const [inChannel, onTeam, sender] = await Promise.all([
    db.from('channel_members').select('user_id').eq('channel_id', channel.id),
    db.from('team_members').select('user_id').eq('team_id', channel.team_id).eq('is_active', true),
    db.from('user_profiles').select('first_name, last_name').eq('id', message.sender_id).maybeSingle(),
  ]);
  if (inChannel.error) return failed(inChannel.error, 'fetch_channel_members');
  if (onTeam.error) return failed(onTeam.error, 'fetch_team_members');
  // A missing name still leaves a useful notification.
  if (sender.error) await deps.reportError(sender.error, { step: 'fetch_sender', messageId });

  // Someone taken off the team can still be in the channel; they get nothing.
  const active = new Set(userIdsOf(onTeam.data));
  const userIds = userIdsOf(inChannel.data).filter((id) => id !== message.sender_id && active.has(id));
  if (userIds.length === 0) return skipped('no_recipients');

  const { error: pushError, sent, failed: refused = 0 } = await deps
    .sendPush({
      userIds,
      ...notificationText(message, fullName(sender.data)),
      data: { kind: 'message', channelId: channel.id },
    })
    .catch((thrown: unknown): PushOutcome => ({ error: thrown ?? 'Push failed' }));
  if (pushError) return failed(pushError, 'push_invoke');
  // It answers 200 even when Expo refuses everything; without this the job would look healthy.
  if (refused > 0 && !sent) return failed(`Expo refused all ${refused} pushes`, 'push_delivery');
  return { status: 200, body: { sent: true, recipients: userIds.length, failed: refused } };
}

function userIdsOf(rows: unknown): string[] {
  return ((rows ?? []) as { user_id: string }[]).map((row) => row.user_id);
}

function fullName(profile: unknown): string {
  const { first_name, last_name } = (profile ?? {}) as { first_name?: string | null; last_name?: string | null };
  return [first_name, last_name].filter(Boolean).join(' ');
}

function notificationText(message: MessageRow, senderName: string): { title: string; body: string } {
  if (message.channels.channel_type === 'direct') {
    return { title: senderName || 'New message', body: shorten(message.body) };
  }
  const text = senderName ? `${senderName}: ${message.body}` : message.body;
  return { title: message.channels.teams?.name || 'Announcement', body: shorten(text) };
}

/** Cuts by character, so an emoji at the end is never split in half. */
function shorten(text: string): string {
  const characters = [...text];
  return characters.length <= MAX_TEXT_LENGTH ? text : `${characters.slice(0, MAX_TEXT_LENGTH - 1).join('')}…`;
}

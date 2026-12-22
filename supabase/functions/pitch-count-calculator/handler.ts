/**
 * What pitch-count-calculator does with one call from the database, apart
 * from the HTTP and client setup in index.ts so it can be tested. Kept free of
 * esm.sh imports: `deno test` can't type-check their SupabaseClient.
 */
import { shouldSendPitchAlert } from '../_shared/alert-cutoff.ts';
import { teamHasFeature, type FeatureClient } from '../_shared/resolve-features.ts';

/** Plays that change a pitch count: a pitch, or one that takes pitches back. */
const COUNTED_EVENT_TYPES = new Set(['pitch_thrown', 'pitch_reverted', 'event_voided', 'game_reset']);

const WARNING_SHARE = 0.75;
const DANGER_SHARE = 0.9;
const UNIQUE_VIOLATION = '23505';

export interface GameEventRecord {
  id: string;
  game_id: string;
  event_type: string;
  payload: Record<string, unknown> | null;
  occurred_at: string;
}

/** One pitcher of the game, as `recount_pitch_counts` answers. */
export interface PitcherCount {
  player_id: string;
  pitch_count: number;
  pitches_on_day: number;
  pitches_7d: number;
  required_rest_days: number | null;
  max_pitches_per_day: number | null;
  max_pitches_per_week: number | null;
}

type DbResult = { data: unknown; error: { message?: string; code?: string } | null };

interface Query extends PromiseLike<DbResult> {
  select(columns: string): Query;
  insert(row: Record<string, unknown>): Query;
  delete(): Query;
  eq(column: string, value: unknown): Query;
  in(column: string, values: unknown[]): Query;
  maybeSingle(): PromiseLike<DbResult>;
}

/** The parts of the service-role client the handler uses. */
export interface PitchCountClient {
  from(table: string): Query;
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<DbResult>;
}

export interface PushRequest {
  userIds: string[];
  title: string;
  body: string;
  data: Record<string, unknown>;
}

/** `sent` is how many notifications the push service got accepted, when it said. */
export interface PushOutcome {
  error: unknown;
  sent: number | null;
}

export interface PitchCountDeps {
  db: PitchCountClient;
  sendPush(request: PushRequest): Promise<PushOutcome>;
  reportError(error: unknown, details: Record<string, unknown>): Promise<void>;
  nowMs: number;
}

export interface HandlerResult {
  status: number;
  body: Record<string, unknown>;
}

type AlertKind = 'daily_warn' | 'daily_danger' | 'weekly_warn' | 'weekly_danger';

interface Alert {
  kind: AlertKind;
  title: string;
  /** Follows the pitcher's name. */
  message: string;
  type: 'pitch_count_alert' | 'pitch_count_weekly_alert';
}

/** Which threshold a total has reached: 90% of the limit, 75%, or none. */
function levelFor(total: number, max: number | null): 'warn' | 'danger' | null {
  if (!max) return null;
  if (total >= Math.floor(max * DANGER_SHARE)) return 'danger';
  if (total >= Math.floor(max * WARNING_SHARE)) return 'warn';
  return null;
}

/** The alerts a pitcher's totals call for; at most one a day and one a week. */
export function alertsFor(count: PitcherCount): Alert[] {
  const alerts: Alert[] = [];
  const daily = levelFor(count.pitches_on_day, count.max_pitches_per_day);
  if (daily) {
    alerts.push({
      kind: `daily_${daily}`,
      title: `${daily === 'danger' ? '🔴' : '🟡'} Pitch Count Alert`,
      message: `has thrown ${count.pitches_on_day} pitches today (limit: ${count.max_pitches_per_day})`,
      type: 'pitch_count_alert',
    });
  }
  const weekly = levelFor(count.pitches_7d, count.max_pitches_per_week);
  if (weekly) {
    alerts.push({
      kind: `weekly_${weekly}`,
      title: `${weekly === 'danger' ? '🔴' : '🟡'} Weekly Pitch Limit Alert`,
      message: `is at ${count.pitches_7d} pitches over the last 7 days (weekly limit: ${count.max_pitches_per_week})`,
      type: 'pitch_count_weekly_alert',
    });
  }
  return alerts;
}

/**
 * The pitchers to check, each with when their newest pitch was thrown: those
 * whose pitches arrived, and for a league game the rest of their team's too,
 * since a pitch can change which team's book counts.
 */
function newestPitches(pitchers: unknown, record: GameEventRecord): Map<string, string> {
  if (pitchers && typeof pitchers === 'object') {
    return new Map(Object.entries(pitchers).map(([id, thrownAt]) => [id, String(thrownAt)]));
  }
  const pitcherId = record.payload?.pitcherId;
  return new Map(typeof pitcherId === 'string' ? [[pitcherId, record.occurred_at]] : []);
}

export async function handlePitchCountCall(
  body: { record?: GameEventRecord; pitchers?: unknown } | null,
  deps: PitchCountDeps,
): Promise<HandlerResult> {
  const record = body?.record;
  if (!body || !record?.game_id) return { status: 400, body: { error: 'Invalid request body' } };
  if (!COUNTED_EVENT_TYPES.has(record.event_type)) return { status: 200, body: { skipped: true } };

  const { db } = deps;
  const gameId = record.game_id;

  // The database counts: undo, void, reset, doubleheaders, rest days and the
  // rule all live in recount_pitch_counts, which finalize and the backfill share.
  const { data, error } = await db.rpc('recount_pitch_counts', { p_game_id: gameId });
  if (error) {
    await deps.reportError(error, { step: 'recount', eventId: record.id, gameId });
    return { status: 500, body: { error: 'Recount failed' } };
  }
  const counts = (data ?? []) as PitcherCount[];
  const answer = (extra: Record<string, unknown> = {}): HandlerResult => ({
    status: 200,
    body: { pitchers: counts.length, ...extra },
  });

  // Taking a pitch back never raises an alert.
  if (record.event_type !== 'pitch_thrown') return answer();

  // An old pitch (a phone syncing hours later) keeps the count current but
  // sends no alert about an outing that is long over.
  const newest = newestPitches(body.pitchers, record);
  const recent = [...newest].filter(([, thrownAt]) => shouldSendPitchAlert(thrownAt, deps.nowMs));
  if (recent.length === 0) return answer({ alertsSkipped: 'stale_event' });

  const pitcherIds = new Set(recent.map(([id]) => id));
  const due = counts
    .filter((count) => pitcherIds.has(count.player_id))
    .flatMap((count) => alertsFor(count).map((alert) => ({ count, alert })));
  if (due.length === 0) return answer();

  const { data: game, error: gameError } = await db.from('games').select('team_id').eq('id', gameId).maybeSingle();
  const teamId = (game as { team_id?: string } | null)?.team_id;
  if (gameError || !teamId) {
    await deps.reportError(gameError ?? 'Game not found', { step: 'fetch_game', eventId: record.id, gameId });
    return { status: 500, body: { error: 'Game read failed' } };
  }

  // Counts are kept on every plan; the alerts are the paid feature, and they
  // are pushes, so the plan must include both.
  for (const feature of ['pitch_count_compliance', 'push_notifications']) {
    const enabled = await teamHasFeature(db as unknown as FeatureClient, teamId, feature, (featureError) =>
      deps.reportError(featureError, { step: 'resolve_features', gameId, teamId }));
    if (!enabled) return answer({ alertsSkipped: 'plan', feature });
  }

  const { data: coaches, error: coachesError } = await db
    .from('team_members')
    .select('user_id')
    .eq('team_id', teamId)
    .in('role', ['head_coach', 'assistant_coach'])
    .eq('is_active', true);
  if (coachesError) {
    await deps.reportError(coachesError, { step: 'fetch_coaches', gameId, teamId });
    return { status: 500, body: { error: 'Coach read failed' } };
  }
  const coachIds = ((coaches ?? []) as { user_id: string }[]).map((coach) => coach.user_id);
  if (coachIds.length === 0) return answer({ alertsSkipped: 'no_coaches' });

  const names = await pitcherNames(due.map(({ count }) => count.player_id), deps, gameId);
  let alertsSent = 0;
  for (const { count, alert } of due) {
    const name = names.get(count.player_id) ?? 'Pitcher';
    if (await sendOnce(count, alert, name, coachIds, gameId, deps)) alertsSent += 1;
  }
  return answer({ alertsSent });
}

/** Names for the alert text; a failed read still alerts, without the name. */
async function pitcherNames(ids: string[], deps: PitchCountDeps, gameId: string): Promise<Map<string, string>> {
  const { data, error } = await deps.db.from('players').select('id, first_name, last_name').in('id', ids);
  if (error) await deps.reportError(error, { step: 'fetch_names', gameId });
  return new Map(
    ((data ?? []) as { id: string; first_name: string | null; last_name: string | null }[]).map((p) => [
      p.id,
      [p.first_name, p.last_name].filter(Boolean).join(' ') || 'Pitcher',
    ]),
  );
}

/**
 * Sends an alert unless this game already sent it for this pitcher. The
 * pitch_count_alerts_sent row is claimed first, so two calls at once can't both
 * send, and given back when nothing was sent (the push failed, Expo refused it,
 * or no coach has the app yet), so the next pitch tries again.
 */
async function sendOnce(
  count: PitcherCount,
  alert: Alert,
  name: string,
  coachIds: string[],
  gameId: string,
  deps: PitchCountDeps,
): Promise<boolean> {
  const context = { gameId, pitcherId: count.player_id, alertKind: alert.kind };
  const { error: claimError } = await deps.db
    .from('pitch_count_alerts_sent')
    .insert({ player_id: count.player_id, game_id: gameId, alert_kind: alert.kind });
  if (claimError) {
    // Without the claim, sending could repeat on every pitch: don't.
    if (claimError.code !== UNIQUE_VIOLATION) await deps.reportError(claimError, { step: 'alert_dedup', ...context });
    return false;
  }

  const { error: pushError, sent } = await settled(deps.sendPush({
    userIds: coachIds,
    title: alert.title,
    body: `${name} ${alert.message}`,
    // `kind` drives the mobile tap-through (opens the game); `type` stays for
    // anything already reading it.
    data: {
      kind: 'game',
      gameId,
      pitcherId: count.player_id,
      pitchCount: count.pitch_count,
      type: alert.type,
      ...(alert.type === 'pitch_count_weekly_alert' ? { pitches7d: count.pitches_7d } : {}),
    },
  }));
  if (!pushError && sent !== 0) return true;

  // push-notifications logs Expo's refusals itself.
  if (pushError) await deps.reportError(pushError, { step: 'push_invoke', ...context });
  const { error: releaseError } = await deps.db
    .from('pitch_count_alerts_sent')
    .delete()
    .eq('player_id', count.player_id)
    .eq('game_id', gameId)
    .eq('alert_kind', alert.kind);
  if (releaseError) await deps.reportError(releaseError, { step: 'alert_release', ...context });
  return false;
}

/** A send that throws counts as failed, so the claim is always given back. */
function settled(sending: Promise<PushOutcome>): Promise<PushOutcome> {
  return sending.catch((error: unknown) => ({ error: error ?? 'Push failed', sent: null }));
}

/** push-notifications answers 200 with `{ sent: 0 }` when Expo refuses every message. */
export function pushOutcome(response: { data: unknown; error: unknown }): PushOutcome {
  const sent = (response.data as { sent?: unknown } | null)?.sent;
  return { error: response.error, sent: typeof sent === 'number' ? sent : null };
}

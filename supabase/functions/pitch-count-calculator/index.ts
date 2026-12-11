/**
 * pitch-count-calculator edge function
 *
 * Triggered via a Supabase Database Webhook on game_events INSERT.
 * For every pitch_thrown event, this function:
 *   1. Aggregates the total pitch count for that pitcher in the game
 *   2. Upserts the pitch_counts row
 *   3. Checks compliance thresholds and dispatches push notifications if needed
 *
 * Scope: this function only tracks pitches thrown by the platform team's own
 * pitchers (events carrying `payload.pitcherId`). Pitches by opposing pitchers
 * carry `payload.opponentPitcherId` instead and are explicitly skipped —
 * compliance is an internal concern of the tracking team. Malformed events
 * missing both fields are logged and skipped rather than erroring, so the
 * webhook never turns routine opponent pitches into 400-error spam.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { corsHeaders, handleCors } from '../_shared/cors.ts';
import { teamHasFeature, type FeatureClient } from '../_shared/resolve-features.ts';
import { gameLocalDate } from '../_shared/game-local-date.ts';
import { internalHeaders, requireInternal } from '../_shared/require-internal.ts';
import { reportEdgeError } from '../_shared/report-error.ts';
import { shouldSendPitchAlert } from '../_shared/alert-cutoff.ts';

/** Stub stamped by pre-a071a02 scoring sessions when no active pitcher was selected. */
const UNKNOWN_PITCHER_STUB = 'unknown-pitcher';

interface GameEventRecord {
  id: string;
  game_id: string;
  event_type: string;
  payload: Record<string, unknown>;
  occurred_at: string;
}

Deno.serve(async (req: Request) => {
  const corsResponse = handleCors(req);
  if (corsResponse) return corsResponse;
  const unauthorized = requireInternal(req);
  if (unauthorized) return unauthorized;

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  );

  let record: GameEventRecord;
  try {
    const body = await req.json();
    record = body.record as GameEventRecord;
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid request body' }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  // Only process pitch_thrown events
  if (record.event_type !== 'pitch_thrown') {
    return new Response(JSON.stringify({ skipped: true }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  const rawPitcherId = record.payload?.pitcherId as string | undefined;
  const opponentPitcherId = record.payload?.opponentPitcherId as string | undefined;

  // Opponent pitch — compliance only tracks own pitchers, so skip silently.
  if (!rawPitcherId && opponentPitcherId) {
    return new Response(JSON.stringify({ skipped: 'opponent_pitcher' }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  // Legacy stub or missing ID — log for visibility but do not error. An error
  // response would mark the webhook delivery as failed and spam the logs.
  if (!rawPitcherId || rawPitcherId === UNKNOWN_PITCHER_STUB) {
    console.warn('pitch-count-calculator: skipping pitch with no identifiable pitcher', {
      eventId: record.id,
      gameId: record.game_id,
      rawPitcherId: rawPitcherId ?? null,
    });
    return new Response(JSON.stringify({ skipped: 'no_pitcher' }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  const pitcherId = rawPitcherId;

  const gameId = record.game_id;

  // 1. Count total pitches by this pitcher in this game
  const { count, error: countError } = await supabase
    .from('game_events')
    .select('id', { count: 'exact', head: true })
    .eq('game_id', gameId)
    .eq('event_type', 'pitch_thrown')
    .eq('payload->>pitcherId', pitcherId);

  if (countError) {
    console.error('Error counting pitches:', countError);
    await reportEdgeError(supabase, 'edge.pitch-count', countError, { step: 'count', eventId: record.id, gameId });
    return new Response(JSON.stringify({ error: countError.message }), {
      status: 500,
      headers: corsHeaders,
    });
  }

  const pitchCount = count ?? 0;

  // 2. Fetch game date and season for compliance lookup
  const { data: game, error: gameError } = await supabase
    .from('games')
    .select('season_id, scheduled_at, time_zone, team_id')
    .eq('id', gameId)
    .single();

  if (gameError || !game) {
    console.error('Error fetching game:', gameError);
    await reportEdgeError(supabase, 'edge.pitch-count', gameError ?? 'Game not found', {
      step: 'fetch_game',
      eventId: record.id,
      gameId,
    });
    return new Response(JSON.stringify({ error: 'Game not found' }), {
      status: 404,
      headers: corsHeaders,
    });
  }

  const gameDate = gameLocalDate(game.scheduled_at, game.time_zone);

  // 3. Upsert pitch_counts row
  const { error: upsertError } = await supabase.from('pitch_counts').upsert(
    {
      game_id: gameId,
      player_id: pitcherId,
      season_id: game.season_id,
      game_date: gameDate,
      pitch_count: pitchCount,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'game_id,player_id' },
  );

  if (upsertError) {
    console.error('Error upserting pitch count:', upsertError);
    await reportEdgeError(supabase, 'edge.pitch-count', upsertError, { step: 'upsert', eventId: record.id, gameId });
    return new Response(JSON.stringify({ error: upsertError.message }), {
      status: 500,
      headers: corsHeaders,
    });
  }

  // An old event (a phone syncing hours later, a replayed webhook) keeps the
  // count current but sends no alert about a game that is long over.
  if (!shouldSendPitchAlert(record.occurred_at, Date.now())) {
    return new Response(JSON.stringify({ pitchCount, alertsSkipped: 'stale_event' }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  // 4. Compliance alerts follow the pitch_count_compliance feature (tier map + overrides).
  //    Pitch counts are tracked either way; only the alerts are gated.
  const alertsEnabled = await teamHasFeature(
    supabase as unknown as FeatureClient,
    game.team_id,
    'pitch_count_compliance',
    (error) =>
      reportEdgeError(supabase, 'edge.pitch-count', error, {
        step: 'resolve_features',
        gameId,
        teamId: game.team_id,
      }),
  );

  if (!alertsEnabled) {
    return new Response(
      JSON.stringify({ pitchCount, feature: 'pitch_count_compliance', alertsSkipped: true }),
      {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      },
    );
  }

  // The alerts are push notifications, so a team without push_notifications
  // gets none (the count above is still written).
  const pushEnabled = await teamHasFeature(
    supabase as unknown as FeatureClient,
    game.team_id,
    'push_notifications',
    (error) =>
      reportEdgeError(supabase, 'edge.pitch-count', error, {
        step: 'resolve_features',
        gameId,
        teamId: game.team_id,
      }),
  );

  if (!pushEnabled) {
    return new Response(
      JSON.stringify({ pitchCount, feature: 'push_notifications', alertsSkipped: true }),
      {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      },
    );
  }

  // 5. Resolve compliance rule: per-player override → DOB auto-match → season default.
  //    Tier 8 F1 replaces the season-only lookup so travel / mixed-age rosters work.
  const { data: ruleIdResult, error: ruleError } = await supabase.rpc(
    'resolve_compliance_rule_for_player',
    { p_player_id: pitcherId, p_game_date: gameDate },
  );
  if (ruleError) {
    console.error('Error resolving compliance rule:', {
      error: ruleError,
      pitcherId,
      gameDate,
    });
    await reportEdgeError(supabase, 'edge.pitch-count', ruleError, { step: 'resolve_rule', pitcherId, gameId, gameDate });
    // Return non-2xx so the database webhook retries rather than silently
    // skipping compliance alerts for this pitch.
    return new Response(JSON.stringify({ error: ruleError.message }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
  const ruleId = ruleIdResult as string | null;

  let rule: { max_pitches_per_day: number; max_pitches_per_week: number | null } | null = null;
  if (ruleId) {
    const { data: ruleRow } = await supabase
      .from('pitch_compliance_rules')
      .select('max_pitches_per_day, max_pitches_per_week')
      .eq('id', ruleId)
      .maybeSingle();
    rule = ruleRow ?? null;
  }

  if (rule) {
    const dispatchAlert = async (
      title: string,
      body: string,
      alertType: string,
      alertKind: 'daily_warn' | 'daily_danger' | 'weekly_warn' | 'weekly_danger',
      payloadExtras: Record<string, unknown> = {},
    ) => {
      // Dedup: one row per (player, game, alert_kind). Insert first; skip the
      // push if the row already exists (duplicate key = already dispatched).
      const { error: dedupError } = await supabase
        .from('pitch_count_alerts_sent')
        .insert({ player_id: pitcherId, game_id: gameId, alert_kind: alertKind });
      if (dedupError) {
        if (dedupError.code === '23505') return; // already sent — silent skip
        console.error('Failed to record alert dedup row:', dedupError);
        await reportEdgeError(supabase, 'edge.pitch-count', dedupError, {
          step: 'alert_dedup',
          pitcherId,
          gameId,
          alertKind,
        });
        return; // fail closed rather than spamming
      }

      const { data: coaches } = await supabase
        .from('team_members')
        .select('user_id')
        .eq('team_id', game.team_id)
        .in('role', ['head_coach', 'assistant_coach'])
        .eq('is_active', true);

      if (!coaches || coaches.length === 0) return;
      const { error: invokeError } = await supabase.functions.invoke('push-notifications', {
        headers: internalHeaders(),
        body: {
          userIds: coaches.map((c: { user_id: string }) => c.user_id),
          title,
          body,
          // `kind` drives the mobile tap-through (opens the game); `type`
          // stays for anything already reading it.
          data: { kind: 'game', gameId, pitcherId, pitchCount, type: alertType, ...payloadExtras },
        },
      });
      if (invokeError) {
        console.warn('push-notifications invoke failed for pitch alert', { gameId, pitcherId, alertKind, invokeError });
        await reportEdgeError(supabase, 'edge.pitch-count', invokeError, {
          step: 'push_invoke',
          gameId,
          pitcherId,
          alertKind,
        });
      }
    };

    // Daily threshold alerts (75% / 90%)
    const max = rule.max_pitches_per_day;
    const warningThreshold = Math.floor(max * 0.75);
    const dangerThreshold = Math.floor(max * 0.9);

    if (pitchCount >= dangerThreshold) {
      await dispatchAlert(
        '🔴 Pitch Count Alert',
        `Pitcher has thrown ${pitchCount} pitches today (limit: ${max})`,
        'pitch_count_alert',
        'daily_danger',
      );
    } else if (pitchCount >= warningThreshold) {
      await dispatchAlert(
        '🟡 Pitch Count Alert',
        `Pitcher has thrown ${pitchCount} pitches today (limit: ${max})`,
        'pitch_count_alert',
        'daily_warn',
      );
    }

    // Weekly rolling-7d threshold alerts (only when the rule has a weekly cap)
    if (rule.max_pitches_per_week) {
      const { data: rolling } = await supabase
        .from('v_pitcher_rolling_7d')
        .select('pitches_7d')
        .eq('player_id', pitcherId)
        .eq('game_date', gameDate)
        .maybeSingle();

      // Missing row = no pitches in the window; treat as 0 rather than falling
      // back to this game's count (which double-counts when the view is slow
      // to propagate or when the pitcher has pitched this week but this game
      // is the first entry).
      const pitches7d = (rolling?.pitches_7d as number | null) ?? 0;
      const weeklyMax = rule.max_pitches_per_week;
      const weeklyWarn = Math.floor(weeklyMax * 0.75);
      const weeklyDanger = Math.floor(weeklyMax * 0.9);

      if (pitches7d >= weeklyDanger) {
        await dispatchAlert(
          '🔴 Weekly Pitch Limit Alert',
          `Pitcher at ${pitches7d} pitches over the last 7 days (weekly limit: ${weeklyMax})`,
          'pitch_count_weekly_alert',
          'weekly_danger',
          { pitches7d },
        );
      } else if (pitches7d >= weeklyWarn) {
        await dispatchAlert(
          '🟡 Weekly Pitch Limit Alert',
          `Pitcher at ${pitches7d} pitches over the last 7 days (weekly limit: ${weeklyMax})`,
          'pitch_count_weekly_alert',
          'weekly_warn',
          { pitches7d },
        );
      }
    }
  }

  return new Response(JSON.stringify({ pitchCount }), {
    status: 200,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
});

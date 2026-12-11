/**
 * practice-notifications-dispatch edge function
 *
 * Scans upcoming practices and fires a pre-practice push to eligible recipients
 * once `scheduled_at - team.practice_notification_lead_minutes` has passed.
 * Called every 5 minutes by the database's pg_cron job
 * `practice-notifications-dispatch`, which sends the `x-internal-secret` header.
 *
 * Idempotency: a row is inserted into `practice_notifications_sent` BEFORE the
 * push is queued. If this function crashes after insert but before invoke, a
 * single notification is lost; we never send duplicates on retry. That tradeoff
 * is intentional — duplicate spam is worse than a rare silent miss.
 *
 * A team whose plan lacks `push_notifications` gets no reminder. Its practices
 * are skipped without a `practice_notifications_sent` row: nothing was sent,
 * so nothing repeats, and a team that upgrades before the practice still gets
 * its reminder on the next tick.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { corsHeaders, handleCors } from '../_shared/cors.ts';
import { internalHeaders, requireInternal } from '../_shared/require-internal.ts';
import { reportEdgeError } from '../_shared/report-error.ts';
import { teamHasFeature, type FeatureClient } from '../_shared/resolve-features.ts';

const COACH_ROLES = ['head_coach', 'assistant_coach', 'athletic_director'];
const WINDOW_DAYS = 7;

interface PracticeCandidate {
  id: string;
  team_id: string;
  scheduled_at: string;
  location: string | null;
  teams: {
    name: string;
    practice_notification_lead_minutes: number;
  } | Array<{ name: string; practice_notification_lead_minutes: number }> | null;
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

  const nowIso = new Date().toISOString();
  const windowIso = new Date(Date.now() + WINDOW_DAYS * 24 * 3600 * 1000).toISOString();

  const { data: candidates, error } = await supabase
    .from('practices')
    .select(
      'id, team_id, scheduled_at, location, teams(name, practice_notification_lead_minutes)',
    )
    .gt('scheduled_at', nowIso)
    .lte('scheduled_at', windowIso);

  if (error) {
    console.error('practice-notifications-dispatch: candidates query failed', error);
    await reportEdgeError(supabase, 'edge.practice-dispatch', error, { step: 'candidates_query' });
    return new Response(JSON.stringify({ error: 'query_failed' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  const nowMs = Date.now();
  let practicesProcessed = 0;
  let pushesAttempted = 0;
  let practicesSkippedByPlan = 0;

  // One feature lookup per team per run, however many of its practices are due.
  const pushByTeam = new Map<string, Promise<boolean>>();
  const teamHasPush = (teamId: string): Promise<boolean> => {
    let lookup = pushByTeam.get(teamId);
    if (!lookup) {
      lookup = teamHasFeature(supabase as unknown as FeatureClient, teamId, 'push_notifications', (error) =>
        reportEdgeError(supabase, 'edge.practice-dispatch', error, { step: 'resolve_features', teamId }),
      );
      pushByTeam.set(teamId, lookup);
    }
    return lookup;
  };

  for (const pr of (candidates ?? []) as unknown as PracticeCandidate[]) {
    const team = Array.isArray(pr.teams) ? pr.teams[0] ?? null : pr.teams;
    const lead = team?.practice_notification_lead_minutes ?? 0;
    if (lead <= 0) continue;

    const fireAtMs = new Date(pr.scheduled_at).getTime() - lead * 60_000;
    if (fireAtMs > nowMs) continue;

    if (!(await teamHasPush(pr.team_id))) {
      practicesSkippedByPlan += 1;
      continue;
    }

    practicesProcessed += 1;

    const [playersResult, coachesResult, alreadyResult] = await Promise.all([
      supabase
        .from('players')
        .select('user_id')
        .eq('team_id', pr.team_id)
        .not('user_id', 'is', null),
      supabase
        .from('team_members')
        .select('user_id')
        .eq('team_id', pr.team_id)
        .eq('is_active', true)
        .in('role', COACH_ROLES),
      supabase
        .from('practice_notifications_sent')
        .select('user_id')
        .eq('practice_id', pr.id)
        .eq('kind', 'pre_practice'),
    ]);

    const already = new Set(
      (alreadyResult.data ?? []).map((r: { user_id: string }) => r.user_id),
    );

    const recipients = new Set<string>();
    for (const p of (playersResult.data ?? []) as Array<{ user_id: string | null }>) {
      if (p.user_id && !already.has(p.user_id)) recipients.add(p.user_id);
    }
    for (const c of (coachesResult.data ?? []) as Array<{ user_id: string }>) {
      if (c.user_id && !already.has(c.user_id)) recipients.add(c.user_id);
    }

    if (recipients.size === 0) continue;

    const userIds = [...recipients];

    // Idempotency FIRST — if push fails afterwards we lose that single send but
    // never double-send on the next cron tick.
    const { error: logErr } = await supabase
      .from('practice_notifications_sent')
      .insert(
        userIds.map((u) => ({
          practice_id: pr.id,
          user_id: u,
          kind: 'pre_practice',
        })),
      );
    if (logErr) {
      console.warn('log insert failed, skipping dispatch for practice', pr.id, logErr);
      await reportEdgeError(supabase, 'edge.practice-dispatch', logErr, { step: 'log_insert', practiceId: pr.id });
      continue;
    }

    const title = `Practice in ${lead} min`;
    const teamName = team?.name ?? '';
    const body = pr.location
      ? teamName
        ? `${teamName} · ${pr.location}`
        : pr.location
      : teamName || 'Get ready!';

    const { error: invokeErr } = await supabase.functions.invoke('push-notifications', {
      headers: internalHeaders(),
      body: {
        userIds,
        title,
        body,
        data: {
          kind: 'pre_practice',
          practiceId: pr.id,
          scheduledAt: pr.scheduled_at,
        },
      },
    });
    if (invokeErr) {
      console.warn('push-notifications invoke failed for practice', pr.id, invokeErr);
      await reportEdgeError(supabase, 'edge.practice-dispatch', invokeErr, {
        step: 'push_invoke',
        practiceId: pr.id,
        recipients: userIds.length,
      });
    }

    pushesAttempted += userIds.length;
  }

  return new Response(
    JSON.stringify({ ok: true, practicesProcessed, pushesAttempted, practicesSkippedByPlan }),
    { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
  );
});

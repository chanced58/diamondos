/**
 * pitch-count-calculator edge function
 *
 * Called by the game_events_notify_pitch_count trigger (through pg_net) once
 * per insert statement and game, when our pitches arrive or a play takes
 * pitches back (undo, void, reset). It recounts the game
 * (`recount_pitch_counts`, which writes `pitch_counts` and the rest days) and
 * pushes an alert to the team's coaches when a pitcher reaches 75% or 90% of a
 * daily or weekly limit. The logic is in handler.ts.
 *
 * A call is about one game and its own team's pitchers. When a league game's
 * other team keeps the book, those pitchers appear in it under
 * `payload.opponentPitcherId`: the trigger then sends the pitcher's own team's
 * game and real player id, so that team's coaches are alerted.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { corsHeaders, handleCors } from '../_shared/cors.ts';
import { internalHeaders, requireInternal } from '../_shared/require-internal.ts';
import { reportEdgeError } from '../_shared/report-error.ts';
import { handlePitchCountCall, pushOutcome, type HandlerResult, type PitchCountClient } from './handler.ts';

function respond({ status, body }: HandlerResult): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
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

  const body = await req.json().catch(() => null);
  try {
    return respond(
      await handlePitchCountCall(body, {
        db: supabase as unknown as PitchCountClient,
        sendPush: async (request) =>
          pushOutcome(await supabase.functions.invoke('push-notifications', { headers: internalHeaders(), body: request })),
        reportError: (error, details) => {
          console.error('pitch-count-calculator', details, error);
          return reportEdgeError(supabase, 'edge.pitch-count', error, details);
        },
        nowMs: Date.now(),
      }),
    );
  } catch (error) {
    console.error('pitch-count-calculator threw', error);
    await reportEdgeError(supabase, 'edge.pitch-count', error, { step: 'unhandled', gameId: body?.record?.game_id });
    return respond({ status: 500, body: { error: 'Unexpected failure' } });
  }
});

/**
 * message-notifications edge function
 *
 * Called by the messages_notify trigger (through pg_net) once per saved
 * announcement or direct message, with `{ messageId }`. Pushes it to the
 * channel's other members who are active on the team, when the team's plan
 * includes push notifications. The logic is in handler.ts.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { corsHeaders, handleCors } from '../_shared/cors.ts';
import { internalHeaders, requireInternal } from '../_shared/require-internal.ts';
import { reportEdgeError } from '../_shared/report-error.ts';
import { handleMessageCall, type HandlerResult, type MessageClient } from './handler.ts';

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
      await handleMessageCall(body, {
        db: supabase as unknown as MessageClient,
        sendPush: async (request) => {
          const { data, error } = await supabase.functions.invoke('push-notifications', {
            headers: internalHeaders(),
            body: request,
          });
          return { error, sent: data?.sent, failed: data?.failed };
        },
        reportError: (error, details) => {
          console.error('message-notifications', details, error);
          return reportEdgeError(supabase, 'edge.message', error, details);
        },
        nowMs: Date.now(),
      }),
    );
  } catch (error) {
    console.error('message-notifications threw', error);
    await reportEdgeError(supabase, 'edge.message', error, { step: 'unhandled' });
    return respond({ status: 500, body: { error: 'Unexpected failure' } });
  }
});

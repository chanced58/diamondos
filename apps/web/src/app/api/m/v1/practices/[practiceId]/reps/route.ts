/**
 * Practice rep logging ("Log a rep") was removed. App builds from before then
 * still show its buttons and POST here; they show a JSON 404's `error`, so
 * this answers with a plain explanation instead of a bare 404. Reads and
 * writes nothing. Delete once the minimum supported app version
 * (`MIN_SUPPORTED_MOBILE_VERSION`) is past every build with the rep buttons.
 */
import { requireApiUser } from '@/lib/api/bearer-auth';
import { serviceResponse } from '@/lib/api/service-response';
import { serviceError } from '@/lib/services/result';

const REP_LOGGING_RETIRED_MESSAGE = 'Logging reps is no longer available. Update the app to remove this tool.';

/** Refuses every rep with `REP_LOGGING_RETIRED_MESSAGE`. */
export async function POST(req: Request): Promise<Response> {
  const auth = await requireApiUser(req);
  if (auth.response) return auth.response;
  return serviceResponse(serviceError('not_found', REP_LOGGING_RETIRED_MESSAGE));
}

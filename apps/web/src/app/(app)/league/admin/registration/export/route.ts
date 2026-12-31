import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/stateless-client';
import { createServerClient } from '@/lib/supabase/server';
import { serviceResponse } from '@/lib/api/service-response';
import { loadLeagueRegistrationAdmin } from '@/lib/services/registration/registration-review';
import { registrationsCsv } from '@/lib/registration/registration-csv';
import { filterRegistrations, parseRegistrationFilters } from '@/lib/registration/registration-filters';
import { serviceError } from '@/lib/services/result';
import { reportError } from '@/lib/errors/report-error';

export const dynamic = 'force-dynamic';

/** Excel reads a CSV as UTF-8 only with a byte order mark, so accented names stay right. */
const UTF8_BOM = '\uFEFF';

function fileNamePart(value: string, fallback: string): string {
  const cleaned = value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || fallback;
}

/**
 * GET /league/admin/registration/export?leagueId=&periodId=[&status=&paid=&waitlisted=]
 * — the review queue's rows, filtered as on screen, as a CSV download. Signed-in
 * league staff of that league (managers too, since they read the queue),
 * through the same loader as the page.
 */
export async function GET(request: Request) {
  const auth = createServerClient();
  const {
    data: { user },
  } = await auth.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const params = new URL(request.url).searchParams;
  const leagueId = params.get('leagueId');
  const periodId = params.get('periodId');
  if (!leagueId || !periodId) return serviceResponse(serviceError('invalid', 'Choose a league and a registration period.'));

  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const result = await loadLeagueRegistrationAdmin(db, user.id, { leagueId, periodId });
  if (!result.ok) return serviceResponse(result);
  const view = result.data;

  const { data: league, error: leagueError } = await db.from('leagues').select('slug').eq('id', leagueId).maybeSingle();
  // The slug only names the file: a failed read is reported and the file is named "league".
  if (leagueError) reportError('registration.review', leagueError, { details: { leagueId, step: 'export-slug' } });
  const slug = fileNamePart((league as { slug: string | null } | null)?.slug ?? '', 'league');
  const season = fileNamePart(view.periods.find((p) => p.id === view.periodId)?.seasonName ?? '', 'season');

  const rows = filterRegistrations(view.rows, parseRegistrationFilters(params));
  return new NextResponse(UTF8_BOM + registrationsCsv(rows, view.questions), {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="registrations-${slug}-${season}.csv"`,
      'Cache-Control': 'no-store',
    },
  });
}

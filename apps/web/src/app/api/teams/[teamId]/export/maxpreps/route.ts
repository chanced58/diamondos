/** `GET /api/teams/:teamId/export/maxpreps[?seasonId=]`: a season's MaxPreps import files as a ZIP, for the team's coaches (cookie session). */
import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@/lib/supabase/server';
import { serviceResponse } from '@/lib/api/service-response';
import { zipResponse } from '@/lib/api/zip-response';
import { rosterServiceClient } from '@/lib/roster/roster-entry-pages';
import { buildMaxPrepsSeasonExport } from '@/lib/services/games/maxpreps-export';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest, { params }: { params: { teamId: string } }): Promise<NextResponse> {
  const { data: { user } } = await createServerClient().auth.getUser();
  if (!user) return NextResponse.json({ error: 'You are signed out. Sign in and try again.' }, { status: 401 });

  const seasonId = req.nextUrl.searchParams.get('seasonId') ?? undefined;
  const result = await buildMaxPrepsSeasonExport(rosterServiceClient(), user.id, { teamId: params.teamId, seasonId });
  return result.ok ? zipResponse(result.data) : serviceResponse(result);
}

/** `GET /api/games/:gameId/export/maxpreps`: one finished game's MaxPreps import file, for the team's coaches (cookie session). */
import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@/lib/supabase/server';
import { serviceResponse } from '@/lib/api/service-response';
import { rosterServiceClient } from '@/lib/roster/roster-entry-pages';
import { buildMaxPrepsGameExport } from '@/lib/services/games/maxpreps-export';

export const dynamic = 'force-dynamic';

export async function GET(_req: NextRequest, { params }: { params: { gameId: string } }): Promise<NextResponse> {
  const { data: { user } } = await createServerClient().auth.getUser();
  if (!user) return NextResponse.json({ error: 'You are signed out. Sign in and try again.' }, { status: 401 });

  const result = await buildMaxPrepsGameExport(rosterServiceClient(), user.id, { gameId: params.gameId });
  if (!result.ok) return serviceResponse(result);
  return new NextResponse(result.data.text, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Disposition': `attachment; filename="${result.data.filename}"`,
      'Cache-Control': 'no-store',
    },
  });
}

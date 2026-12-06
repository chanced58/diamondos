import { createClient } from '@supabase/supabase-js';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { LEAGUE_MEDIA_MAX_BYTES, LEAGUE_MEDIA_TYPES, PROMOTION_KINDS } from '@baseball/shared';
import { createServerClient } from '@/lib/supabase/server';
import { serviceResponse } from '@/lib/api/service-response';
import { LEAGUE_MEDIA_BUCKET, leagueMediaPublicUrl } from '@/lib/league-home/promotions';
import { authorizePromotionWrite, mediaFolder } from '@/lib/services/league-admin/league-promotions';
import { reportError } from '@/lib/errors/report-error';

/**
 * POST /api/league/media — uploads a photo for a league announcement or
 * sponsor ad to the league-media bucket. Multipart: "file", "leagueId", "kind"
 * (announcements | sponsorAds). League admins and platform admins, on a plan
 * with league management. The photo gets a fresh name, so a replaced photo is
 * never served from a cache; the save then sends the returned path.
 */

const fieldsSchema = z.object({ leagueId: z.string().uuid(), kind: z.enum(PROMOTION_KINDS) });

const EXTENSION_BY_TYPE: Record<(typeof LEAGUE_MEDIA_TYPES)[number], string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};

function isMediaType(type: string): type is (typeof LEAGUE_MEDIA_TYPES)[number] {
  return (LEAGUE_MEDIA_TYPES as readonly string[]).includes(type);
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const auth = createServerClient();
  const {
    data: { user },
  } = await auth.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ error: 'Send the photo as a form upload.' }, { status: 400 });
  }
  const fields = fieldsSchema.safeParse({ leagueId: formData.get('leagueId'), kind: formData.get('kind') });
  if (!fields.success) return NextResponse.json({ error: 'Invalid league or kind.' }, { status: 400 });
  const file = formData.get('file');
  if (!(file instanceof Blob)) return NextResponse.json({ error: 'No photo provided.' }, { status: 400 });
  if (!isMediaType(file.type)) return NextResponse.json({ error: 'Use a PNG, JPEG or WebP photo.' }, { status: 400 });
  if (file.size > LEAGUE_MEDIA_MAX_BYTES) return NextResponse.json({ error: 'Photos can be at most 5 MB.' }, { status: 400 });

  const { leagueId, kind } = fields.data;
  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const access = await authorizePromotionWrite(db, user.id, leagueId);
  if (!access.ok) return serviceResponse(access);

  const path = `${leagueId}/${mediaFolder(kind)}/${crypto.randomUUID()}.${EXTENSION_BY_TYPE[file.type]}`;
  const { error } = await db.storage
    .from(LEAGUE_MEDIA_BUCKET)
    .upload(path, await file.arrayBuffer(), { contentType: file.type, upsert: false });
  if (error) {
    reportError('league.promotions', error, { userId: user.id, details: { leagueId, kind, step: 'upload' } });
    return NextResponse.json({ error: 'Upload failed. Please try again.' }, { status: 500 });
  }

  return NextResponse.json({ path, publicUrl: leagueMediaPublicUrl(db, path) });
}

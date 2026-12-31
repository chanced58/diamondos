import { createClient } from '@/lib/supabase/stateless-client';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { LEAGUE_MEDIA_MAX_BYTES, LEAGUE_MEDIA_TYPES, PROMOTION_KINDS } from '@baseball/shared';
import { createServerClient } from '@/lib/supabase/server';
import { serviceResponse } from '@/lib/api/service-response';
import { LEAGUE_MEDIA_BUCKET, leagueMediaPublicUrl } from '@/lib/league-home/promotions';
import { authorizePromotionWrite } from '@/lib/services/league-admin/league-promotions';
import { authorizeOrganizationPromotionWrite } from '@/lib/services/organizations/organization-promotions';
import { authorizeTeamSponsorWrite } from '@/lib/services/teams/team-sponsors';
import { isTeamOwner, mediaPrefix, promotionErrorArea, type PromotionOwner } from '@/lib/services/promotions/owner';
import { reportError } from '@/lib/errors/report-error';

/**
 * POST /api/league/media — uploads a photo for a league's or an
 * organization's announcement or sponsor ad to the league-media bucket.
 * Multipart: "file", exactly one of "leagueId", "organizationId", "teamId" or
 * "opponentTeamId", and "kind" (announcements | sponsorAds). League admins
 * (organization admins for an organization) and platform admins, on a plan
 * with league management. A team's sponsor photos (kind sponsorAds only) are
 * uploaded by its coaches and its leagues' admins, where its plan includes
 * sponsors (`authorizeTeamSponsorWrite`). The photo gets a fresh name, so a
 * replaced photo is never served from a cache; the save then sends the
 * returned path.
 */

const fieldsSchema = z
  .object({
    leagueId: z.string().uuid().optional(),
    organizationId: z.string().uuid().optional(),
    teamId: z.string().uuid().optional(),
    opponentTeamId: z.string().uuid().optional(),
    kind: z.enum(PROMOTION_KINDS),
  })
  .refine((fields) => [fields.leagueId, fields.organizationId, fields.teamId, fields.opponentTeamId].filter(Boolean).length === 1)
  // A team has sponsor ads only.
  .refine((fields) => !(fields.teamId || fields.opponentTeamId) || fields.kind === 'sponsorAds');

const EXTENSION_BY_TYPE: Record<MediaType, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};

type MediaType = (typeof LEAGUE_MEDIA_TYPES)[number];

/** Room for the form's other fields and multipart framing beside a 5 MB photo. */
const MAX_BODY_BYTES = LEAGUE_MEDIA_MAX_BYTES + 64 * 1024;

function startsWith(bytes: Uint8Array, signature: number[], offset = 0): boolean {
  return signature.every((byte, i) => bytes[offset + i] === byte);
}

/** The image type the file's own bytes show (its declared type can say anything), or null. */
function sniffMediaType(bytes: Uint8Array): MediaType | null {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)) return 'image/webp';
  return null;
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const auth = createServerClient();
  const {
    data: { user },
  } = await auth.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  // Refuse an oversized upload before reading it into memory. Browsers always
  // send the length of a form upload, so one without it (chunked) is refused
  // rather than read to the end.
  const lengthHeader = request.headers.get('content-length');
  if (!lengthHeader) return NextResponse.json({ error: 'Send the photo as a form upload.' }, { status: 411 });
  const declaredLength = Number(lengthHeader);
  if (!Number.isFinite(declaredLength) || declaredLength > MAX_BODY_BYTES) {
    return NextResponse.json({ error: 'Photos can be at most 5 MB.' }, { status: 413 });
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ error: 'Send the photo as a form upload.' }, { status: 400 });
  }
  const fields = fieldsSchema.safeParse({
    leagueId: formData.get('leagueId') ?? undefined,
    organizationId: formData.get('organizationId') ?? undefined,
    teamId: formData.get('teamId') ?? undefined,
    opponentTeamId: formData.get('opponentTeamId') ?? undefined,
    kind: formData.get('kind'),
  });
  if (!fields.success) return NextResponse.json({ error: 'Invalid league or kind.' }, { status: 400 });
  const file = formData.get('file');
  if (!(file instanceof Blob)) return NextResponse.json({ error: 'No photo provided.' }, { status: 400 });
  if (file.size > LEAGUE_MEDIA_MAX_BYTES) return NextResponse.json({ error: 'Photos can be at most 5 MB.' }, { status: 400 });
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = sniffMediaType(bytes);
  if (!type) return NextResponse.json({ error: 'Use a PNG, JPEG or WebP photo.' }, { status: 400 });

  const { leagueId, organizationId, teamId, opponentTeamId, kind } = fields.data;
  const owner: PromotionOwner = leagueId
    ? { kind: 'league', id: leagueId }
    : organizationId
      ? { kind: 'organization', id: organizationId }
      : teamId
        ? { kind: 'team', id: teamId }
        : { kind: 'opponent_team', id: opponentTeamId! };
  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const access =
    owner.kind === 'league'
      ? await authorizePromotionWrite(db, user.id, owner.id)
      : isTeamOwner(owner)
        ? await authorizeTeamSponsorWrite(db, user.id, owner)
        : await authorizeOrganizationPromotionWrite(db, user.id, owner.id);
  if (!access.ok) return serviceResponse(access);

  const path = `${mediaPrefix(owner, kind)}${crypto.randomUUID()}.${EXTENSION_BY_TYPE[type]}`;
  const { error } = await db.storage.from(LEAGUE_MEDIA_BUCKET).upload(path, bytes, { contentType: type, upsert: false });
  if (error) {
    const ownerDetail =
      owner.kind === 'league'
        ? { leagueId: owner.id }
        : owner.kind === 'organization'
          ? { organizationId: owner.id }
          : owner.kind === 'team'
            ? { teamId: owner.id }
            : { opponentTeamId: owner.id };
    reportError(promotionErrorArea(owner), error, { userId: user.id, details: { ...ownerDetail, kind, step: 'upload' } });
    return NextResponse.json({ error: 'Upload failed. Please try again.' }, { status: 500 });
  }

  return NextResponse.json({ path, publicUrl: leagueMediaPublicUrl(db, path) });
}

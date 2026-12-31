'use server';

import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/stateless-client';
import { Feature, teamMascotSchema } from '@baseball/shared';
import { createServerClient } from '@/lib/supabase/server';
import { loadFeaturesWithTier } from '@/lib/features/effective-features';

export async function uploadTeamBrandingAction(
  formData: FormData,
): Promise<{ error: string } | null> {
  const authClient = createServerClient();
  const { data: { user } } = await authClient.auth.getUser();
  if (!user) return { error: 'Not authenticated — please log in again.' };

  const teamId        = formData.get('teamId') as string;
  const primaryColor  = formData.get('primaryColor') as string;
  const secondaryColor = formData.get('secondaryColor') as string;
  const logoFile      = formData.get('logo') as File | null;

  if (!teamId) return { error: 'Missing required fields.' };

  // Absent leaves the saved mascot alone; blank clears it.
  const mascotField = formData.get('mascot');
  const mascot = mascotField === null ? undefined : teamMascotSchema.safeParse(mascotField);
  if (mascot && !mascot.success) return { error: mascot.error.issues[0].message };

  const db = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );

  // Verify caller is head_coach or athletic_director for this team
  const { data: membership } = await db
    .from('team_members')
    .select('role')
    .eq('team_id', teamId)
    .eq('user_id', user.id)
    .eq('is_active', true)
    .maybeSingle();

  if (!membership || !['head_coach', 'assistant_coach', 'athletic_director'].includes(membership.role)) {
    return { error: 'Only coaches can update team branding.' };
  }

  // The page hides the form without the feature; this holds the same rule for direct calls,
  // including a team a platform admin forced Custom branding off for. A failed lookup falls
  // back to the tier's defaults, which ignore overrides (tier null), so it refuses instead.
  const resolved = (await loadFeaturesWithTier(db, 'team', [teamId])).get(teamId);
  if (!resolved || resolved.tier === null) {
    return { error: "Couldn't check this team's plan. Try again." };
  }
  if (!resolved.features.has(Feature.CUSTOM_BRANDING)) {
    return { error: "Custom branding isn't on this team's plan." };
  }

  // If a logo file was provided, upload it and update the logo URL
  if (logoFile && logoFile.size > 0) {
    const ext = logoFile.name.split('.').pop()?.toLowerCase() ?? 'png';
    const storagePath = `${teamId}/logo.${ext}`;

    // Ensure the bucket exists (idempotent)
    const { error: bucketError } = await db.storage.createBucket('team-logos', { public: true });
    if (bucketError && !bucketError.message.toLowerCase().includes('already exists') && !bucketError.message.toLowerCase().includes('duplicate')) {
      return { error: `Storage setup failed: ${bucketError.message}` };
    }

    const { error: uploadError } = await db.storage
      .from('team-logos')
      .upload(storagePath, logoFile, { upsert: true, contentType: logoFile.type });

    if (uploadError) return { error: `Upload failed: ${uploadError.message}` };

    const { data: { publicUrl } } = db.storage.from('team-logos').getPublicUrl(storagePath);
    const cacheBustedUrl = `${publicUrl}?v=${Date.now()}`;

    const { error: logoError } = await db
      .from('teams')
      .update({ logo_url: cacheBustedUrl, updated_at: new Date().toISOString() })
      .eq('id', teamId);

    if (logoError) return { error: `Failed to save logo: ${logoError.message}` };
  }

  // Persist colors and mascot — always save when provided, even without a new logo
  if (primaryColor || secondaryColor || mascot) {
    const { error: brandingError } = await db
      .from('teams')
      .update({
        ...(primaryColor || secondaryColor
          ? { primary_color: primaryColor || null, secondary_color: secondaryColor || null }
          : {}),
        ...(mascot ? { mascot: mascot.data } : {}),
        updated_at: new Date().toISOString(),
      })
      .eq('id', teamId);

    if (brandingError) return { error: `Failed to save branding: ${brandingError.message}` };
  }

  revalidatePath('/', 'layout');
  return null;
}

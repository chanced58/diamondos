'use server';

import { revalidatePath } from 'next/cache';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/stateless-client';
import { createServerClient } from '@/lib/supabase/server';
import { resolveAppOrigin } from '@/lib/auth/app-url';
import type { AdminDatabase } from '../database-types';
import { setPlan } from '@/lib/services/billing/plans';

export async function markInviteAcceptedAction(formData: FormData): Promise<void> {
  const authClient = createServerClient();
  const { data: { user } } = await authClient.auth.getUser();
  if (!user) return;

  const adminUserId = (formData.get('adminUserId') as string)?.trim();
  if (!adminUserId) return;

  const supabase = createClient<AdminDatabase>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );

  // Gate: platform admin only
  const { data: profile } = await supabase
    .from('user_profiles')
    .select('is_platform_admin')
    .eq('id', user.id)
    .single();

  if (!profile?.is_platform_admin) return;

  await supabase
    .from('user_profiles')
    .update({ has_set_password: true })
    .eq('id', adminUserId);

  // League admins are listed on the nested league pages under /admin/organizations.
  revalidatePath('/admin/organizations', 'layout');
}

export async function inviteLeagueAdminAction(_prevState: string | null | undefined, formData: FormData) {
  const authClient = createServerClient();
  const { data: { user }, error: authError } = await authClient.auth.getUser();

  if (authError) return `Auth error: ${authError.message}`;
  if (!user) return 'Not authenticated — please log in again.';

  const email = ((formData.get('email') as string) || '').trim().toLowerCase();
  const firstName = ((formData.get('firstName') as string) || '').trim();
  const lastName = ((formData.get('lastName') as string) || '').trim();
  const VALID_TIERS = ['free', 'starter', 'pro'] as const;
  const rawTier = ((formData.get('tier') as string) || 'free').trim().toLowerCase();
  const tier = VALID_TIERS.find((validTier) => validTier === rawTier) ?? 'free';

  if (!email) return 'Email is required.';
  if (!firstName) return 'First name is required.';
  if (!lastName) return 'Last name is required.';

  const supabase = createClient<AdminDatabase>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );

  // Gate: platform admin only
  const { data: profile } = await supabase
    .from('user_profiles')
    .select('is_platform_admin')
    .eq('id', user.id)
    .single();

  if (!profile?.is_platform_admin) return 'Platform admin access required.';

  const db = supabase;

  // 1. Create league with placeholder name (no setup_completed_at → wizard triggers)
  const placeholderName = `${firstName} ${lastName}'s League`;
  const { data: league, error: leagueError } = await db
    .from('leagues')
    .insert({
      name: placeholderName,
      created_by: user.id,
      schedules_games: formData.get('schedulesGames') === 'on',
    })
    .select()
    .single();

  if (leagueError) return `League creation failed: ${leagueError.message}`;

  const leagueId = league.id;
  const autoOrganizationId = league.organization_id;

  // Rollback helper
  async function rollbackLeague() {
    const steps = [
      { step: 'subscriptions', result: await db.from('subscriptions').delete().eq('league_id', leagueId) },
      { step: 'league_channel_members', result: await db.from('league_channel_members').delete().eq('league_channel_id', leagueId) },
      { step: 'league_channels', result: await db.from('league_channels').delete().eq('league_id', leagueId) },
      { step: 'leagues', result: await db.from('leagues').delete().eq('id', leagueId) },
    ];
    // The trigger gave the league an automatic organization; drop it when nothing else uses it.
    if (autoOrganizationId) {
      steps.push({
        step: 'organizations',
        result: await db.from('organizations').delete().eq('id', autoOrganizationId).eq('auto_created', true),
      });
    }
    for (const { step, result } of steps) {
      if (result.error) {
        console.error(`inviteLeagueAdminAction rollback failed at ${step}`, { leagueId, organizationId: autoOrganizationId, error: result.error });
      }
    }
  }

  // 2. Resolve user (existing or invite new)
  let adminUserId: string;

  const { data: existingProfile } = await supabase
    .from('user_profiles')
    .select('id')
    .eq('email', email)
    .maybeSingle();

  if (existingProfile) {
    adminUserId = existingProfile.id;
  } else {
    const appOrigin = resolveAppOrigin();
    if (!appOrigin) {
      await rollbackLeague();
      return 'Invitations are unavailable: the site address is not configured.';
    }
    const redirectTo = `${appOrigin}/auth/callback`;
    const { data: inviteData, error: inviteError } = await supabase.auth.admin.inviteUserByEmail(
      email,
      { redirectTo, data: { first_name: firstName, last_name: lastName } },
    );
    if (inviteError) {
      await rollbackLeague();
      return `Invite failed: ${inviteError.message}`;
    }
    adminUserId = inviteData.user.id;

    const { error: profileError } = await supabase.from('user_profiles').upsert({
      id: adminUserId,
      email,
      first_name: firstName,
      last_name: lastName,
    });
    if (profileError) {
      await rollbackLeague();
      return `Profile creation failed: ${profileError.message}`;
    }
  }

  // 3. Add as league admin
  const { error: staffError } = await db.from('league_staff').insert({
    league_id: league.id,
    user_id: adminUserId,
    role: 'league_admin',
  });
  if (staffError) {
    await rollbackLeague();
    return `Staff assignment failed: ${staffError.message}`;
  }

  // 4. Create default Announcements channel. A trigger adds its members: the
  // league admin (with post permission) and coaches of member teams.
  const { error: channelError } = await db
    .from('league_channels')
    .insert({
      league_id: league.id,
      channel_type: 'announcement',
      name: 'League Announcements',
      description: 'Official league-wide announcements',
      created_by: user.id,
    });
  if (channelError) {
    await rollbackLeague();
    return `Channel creation failed: ${channelError.message}`;
  }

  // 5. The league's plan, through set_subscription_plan (the organization plan rules)
  const plan = await setPlan(db as unknown as SupabaseClient, user.id, {
    entityType: 'league',
    entityId: league.id,
    tier,
    status: 'active',
    createOnly: true,
  });
  if (!plan.ok) {
    await rollbackLeague();
    return `Subscription creation failed: ${plan.error}`;
  }

  revalidatePath('/admin/organizations', 'layout');

  // Return success message (prefixed with "ok:" so the form can detect it)
  const action = existingProfile ? 'added' : 'invited';
  const tierLabel = tier.charAt(0).toUpperCase() + tier.slice(1);
  return `ok:${firstName} ${lastName} has been ${action} as league admin for "${placeholderName}" (${tierLabel} tier).`;
}

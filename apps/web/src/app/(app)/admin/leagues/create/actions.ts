'use server';

import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/stateless-client';
import { createServerClient } from '@/lib/supabase/server';
import { resolveAppOrigin } from '@/lib/auth/app-url';
import { createLeagueSchema } from '@baseball/shared';

export async function createLeagueAction(_prevState: string | null | undefined, formData: FormData) {
  const authClient = createServerClient();
  const { data: { user }, error: authError } = await authClient.auth.getUser();

  if (authError) return `Auth error: ${authError.message}`;
  if (!user) return 'Not authenticated — please log in again.';

  const raw = {
    name: (formData.get('name') ?? '') as string,
    description: (formData.get('description') ?? undefined) as string | undefined,
    stateCode: (formData.get('stateCode') ?? undefined) as string | undefined,
  };

  const adminEmail = ((formData.get('adminEmail') as string) || '').trim().toLowerCase();
  const adminFirstName = ((formData.get('adminFirstName') as string) || '').trim();
  const adminLastName = ((formData.get('adminLastName') as string) || '').trim();
  const organizationId = ((formData.get('organizationId') as string) || '').trim() || null;
  const schedulesGames = formData.get('schedulesGames') === 'on';
  const assignDifferentAdmin = adminEmail.length > 0;

  const parsed = createLeagueSchema.safeParse(raw);
  if (!parsed.success) {
    return parsed.error.errors[0].message;
  }

  const supabase = createClient(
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

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as any;

  // 1. Create the league first (before inviting anyone)
  const { data: league, error: leagueError } = await db
    .from('leagues')
    .insert({
      name: parsed.data.name,
      description: parsed.data.description ?? null,
      state_code: parsed.data.stateCode ?? null,
      created_by: user.id,
      organization_id: organizationId,
      schedules_games: schedulesGames,
    })
    .select()
    .single();
  if (leagueError) return `League insert failed: ${leagueError.message}`;

  // Helper to clean up the league and all related records on failure
  async function rollbackLeague() {
    const steps = [
      { step: 'league_channel_members', result: await db.from('league_channel_members').delete().eq('league_channel_id', league.id) },
      { step: 'league_channels', result: await db.from('league_channels').delete().eq('league_id', league.id) },
      { step: 'leagues', result: await db.from('leagues').delete().eq('id', league.id) },
    ];
    // The trigger gave a league created with no organization an automatic one;
    // drop it then. A picked organization stays, even an automatic one.
    if (!organizationId && league.organization_id) {
      steps.push({
        step: 'organizations',
        result: await db.from('organizations').delete().eq('id', league.organization_id).eq('auto_created', true),
      });
    }
    for (const { step, result } of steps) {
      if (result.error) {
        console.error(`createLeagueAction rollback failed at ${step}`, { leagueId: league.id, organizationId: league.organization_id, error: result.error });
      }
    }
  }

  // 2. Resolve the league admin (invite if needed, after league exists). A
  // platform admin holds no league seat, so with no admin email the league
  // has no admin until one is invited.
  let leagueAdminUserId: string | null = null;

  if (assignDifferentAdmin) {
    const { data: existingProfile } = await supabase
      .from('user_profiles')
      .select('id')
      .eq('email', adminEmail)
      .maybeSingle();

    if (existingProfile) {
      leagueAdminUserId = existingProfile.id;
    } else {
      const appOrigin = resolveAppOrigin();
      if (!appOrigin) {
        await rollbackLeague();
        return 'Invitations are unavailable: the site address is not configured.';
      }
      const redirectTo = `${appOrigin}/auth/callback`;
      const { data: inviteData, error: inviteError } = await supabase.auth.admin.inviteUserByEmail(
        adminEmail,
        { redirectTo, data: { first_name: adminFirstName, last_name: adminLastName } },
      );
      if (inviteError) {
        await rollbackLeague();
        return `Admin invite failed: ${inviteError.message}`;
      }
      leagueAdminUserId = inviteData.user.id;

      const { error: profileError } = await supabase.from('user_profiles').upsert({
        id: leagueAdminUserId,
        email: adminEmail,
        first_name: adminFirstName || null,
        last_name: adminLastName || null,
      });
      if (profileError) {
        await rollbackLeague();
        return `Profile creation failed: ${profileError.message}`;
      }
    }
  }

  // 3. Add league admin. An admin of the league's organization already holds a
  // league_admin seat here: the seat sync made it when the league was inserted
  // (org_granted), so a second insert would hit league_staff's unique key.
  const { data: existingSeat, error: seatReadError } = leagueAdminUserId
    ? await db
        .from('league_staff')
        .select('id, org_granted')
        .eq('league_id', league.id)
        .eq('user_id', leagueAdminUserId)
        .maybeSingle()
    : { data: null, error: null };
  if (seatReadError) {
    console.error(
      `[admin-leagues] league_staff read failed league=${league.id} user=${leagueAdminUserId} actor=${user.id}:`,
      seatReadError,
    );
    await rollbackLeague();
    return `Staff lookup failed: ${seatReadError.message}`;
  }

  if (leagueAdminUserId && !existingSeat) {
    const { error: staffError } = await db.from('league_staff').insert({
      league_id: league.id,
      user_id: leagueAdminUserId,
      role: 'league_admin',
    });
    if (staffError) {
      await rollbackLeague();
      return `Staff insert failed: ${staffError.message}`;
    }
  }

  // 4. Create default Announcements channel. A trigger adds its members: the
  // league admin, if any (with post permission), and coaches of member teams.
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
    return `Channel insert failed: ${channelError.message}`;
  }

  redirect(`/admin/leagues/${league.id}`);
}

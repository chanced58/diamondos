import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/stateless-client';
import type { Database } from '@baseball/database';
import { createServerClient } from '@/lib/supabase/server';
import { resolveAppOrigin } from '@/lib/auth/app-url';

export async function POST(req: NextRequest) {
  const authClient = createServerClient();
  const { data: { user }, error: authError } = await authClient.auth.getUser();

  if (authError || !user) {
    return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  }

  const supabase = createClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );

  // Verify platform admin
  const { data: profile } = await supabase
    .from('user_profiles')
    .select('is_platform_admin')
    .eq('id', user.id)
    .single();

  if (!profile?.is_platform_admin) {
    return NextResponse.json({ error: 'Platform admin access required' }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON in request body' }, { status: 400 });
  }

  const { leagueId, email, firstName, lastName, role } = body as {
    leagueId: string;
    email: string;
    firstName?: string;
    lastName?: string;
    role: string;
  };

  if (!leagueId || !email || !role) {
    return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
  }

  if (role !== 'league_admin' && role !== 'league_manager') {
    return NextResponse.json({ error: `Invalid role: ${role}` }, { status: 400 });
  }

  // Verify the league exists
  const { data: league } = await supabase
    .from('leagues')
    .select('id')
    .eq('id', leagueId)
    .maybeSingle();
  if (!league) {
    return NextResponse.json({ error: 'League not found' }, { status: 404 });
  }

  // Check if user already exists via user_profiles (avoids listUsers pagination limits)
  const { data: existingProfile } = await supabase
    .from('user_profiles')
    .select('id')
    .eq('email', email.toLowerCase())
    .maybeSingle();

  const existingUser = existingProfile ? { id: existingProfile.id } : null;

  let staffUserId: string;

  if (existingUser) {
    staffUserId = existingUser.id;

    // Check if already a staff member of this league
    const { data: existingStaff } = await supabase
      .from('league_staff')
      .select('id, org_granted')
      .eq('league_id', leagueId)
      .eq('user_id', staffUserId)
      .maybeSingle();

    if (existingStaff?.org_granted) {
      return NextResponse.json(
        { error: 'This person is already an admin of this league through its organization.' },
        { status: 409 },
      );
    }
    if (existingStaff) {
      return NextResponse.json({ error: 'User is already a staff member of this league' }, { status: 409 });
    }
  } else {
    // Invite new user
    const appOrigin = resolveAppOrigin();
    if (!appOrigin) {
      return NextResponse.json({ error: 'Invitations are unavailable: the site address is not configured.' }, { status: 503 });
    }
    const redirectTo = `${appOrigin}/auth/callback`;
    const { data: inviteData, error: inviteError } = await supabase.auth.admin.inviteUserByEmail(
      email,
      { redirectTo, data: { first_name: firstName, last_name: lastName } },
    );
    if (inviteError) {
      return NextResponse.json({ error: inviteError.message }, { status: 500 });
    }
    staffUserId = inviteData.user.id;

    // Create user profile
    const { error: profileError } = await supabase.from('user_profiles').upsert({
      id: staffUserId,
      email: email.toLowerCase(),
      first_name: firstName || '',
      last_name: lastName || '',
    });
    if (profileError) {
      return NextResponse.json({ error: `Profile creation failed: ${profileError.message}` }, { status: 500 });
    }
  }

  // Add to league_staff. A trigger adds them to the league's channels with
  // post permission.
  const { error: staffError } = await supabase.from('league_staff').insert({
    league_id: leagueId,
    user_id: staffUserId,
    role,
  });

  if (staffError) {
    return NextResponse.json({ error: staffError.message }, { status: 500 });
  }

  const action = existingUser ? 'added' : 'invited';
  return NextResponse.json({
    message: `Staff member ${action} successfully`,
    userId: staffUserId,
  });
}

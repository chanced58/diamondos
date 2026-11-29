'use server';

import { cookies } from 'next/headers';
import { createClient } from '@supabase/supabase-js';
import { getLeagueSeatsForUser } from '@baseball/database';
import { createServerClient } from '@/lib/supabase/server';
import { ACTIVE_LEAGUE_COOKIE } from './active-league-cookie';

const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

/**
 * Remembers `leagueId` as the user's working league, only when they hold a
 * seat in it. (Lives apart from `active-league-cookie.ts` because a
 * 'use server' file may export only async functions.)
 */
export async function setActiveLeagueAction(leagueId: string): Promise<void> {
  if (typeof leagueId !== 'string' || !leagueId.trim()) return;

  const supabase = createServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return;

  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceRoleKey) return;
  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, serviceRoleKey);

  const seats = await getLeagueSeatsForUser(db, user.id);
  if (!seats.some((seat) => seat.id === leagueId)) return;

  cookies().set(ACTIVE_LEAGUE_COOKIE, leagueId, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    maxAge: ONE_YEAR_SECONDS,
  });
}

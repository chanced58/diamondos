'use server';

import { cookies } from 'next/headers';
import { createClient } from '@/lib/supabase/stateless-client';
import { getLeagueSeatsForUser } from '@baseball/database';
import { createServerClient } from '@/lib/supabase/server';
import { ACTIVE_LEAGUE_COOKIE } from './active-league-cookie';

const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

/**
 * Remembers `leagueId` as the user's working league, only when they hold a
 * seat in it. `ok: false` when it remembered nothing (no user, no seat in that
 * league, or the server is not configured); a failed seat read throws.
 * (Lives apart from `active-league-cookie.ts` because a 'use server' file may
 * export only async functions.)
 */
export async function setActiveLeagueAction(leagueId: string): Promise<{ ok: boolean }> {
  if (typeof leagueId !== 'string' || !leagueId.trim()) return { ok: false };

  const supabase = createServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false };

  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceRoleKey) {
    console.error(`[league-admin] set active league failed league=${leagueId} actor=${user.id}: service role key missing`);
    return { ok: false };
  }
  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, serviceRoleKey);

  const seats = await getLeagueSeatsForUser(db, user.id);
  if (!seats.some((seat) => seat.id === leagueId)) return { ok: false };

  cookies().set(ACTIVE_LEAGUE_COOKIE, leagueId, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    maxAge: ONE_YEAR_SECONDS,
  });
  return { ok: true };
}

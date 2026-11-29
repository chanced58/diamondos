import type { SupabaseClient } from '@supabase/supabase-js';
import { getLeagueSeatsForUser } from '@baseball/database';
import { getActiveLeague } from '@/lib/active-league';
import { getActiveTeam } from '@/lib/active-team';
import { getLeagueAccess } from '@/lib/league-access';
import { readActiveLeagueId } from './active-league-cookie';

type LeagueSeat = Awaited<ReturnType<typeof getLeagueSeatsForUser>>[number];

export interface AdminLeague {
  id: string;
  name: string;
  isLeagueAdmin: boolean;
  seat: LeagueSeat;
}

export interface LeagueSeatHints {
  requestedLeagueId?: string | null;
  rememberedLeagueId?: string | null;
  activeTeamLeagueId?: string | null;
}

/**
 * Pure: which seat a page works on. Tries the requested league (`?leagueId=`),
 * the remembered one (`active-league-id` cookie), the active team's league,
 * then the first seat. A hint that matches none of the user's seats — a stale
 * cookie, someone else's league id — is skipped, never an error.
 */
export function pickLeagueSeat(seats: LeagueSeat[], hints: LeagueSeatHints): LeagueSeat | null {
  const candidates = [hints.requestedLeagueId, hints.rememberedLeagueId, hints.activeTeamLeagueId];
  for (const leagueId of candidates) {
    if (!leagueId) continue;
    const match = seats.find((seat) => seat.id === leagueId);
    if (match) return match;
  }
  return seats[0] ?? null;
}

/**
 * Pure: whether the app layout sends the user to the setup wizard. Only a
 * user with no team whose one and only league is not set up yet; someone
 * with several leagues picks one from League Admin instead.
 */
export function shouldRedirectToSetup(input: { hasActiveTeam: boolean; seats: LeagueSeat[] }): string | null {
  if (input.hasActiveTeam || input.seats.length !== 1) return null;
  const [onlySeat] = input.seats;
  if (onlySeat.setup_completed_at) return null;
  return `/league/setup?leagueId=${encodeURIComponent(onlySeat.id)}`;
}

async function loadActiveTeamLeagueId(
  supabase: Parameters<typeof getActiveTeam>[0],
  userId: string,
): Promise<string | null> {
  const activeTeam = await getActiveTeam(supabase, userId);
  if (!activeTeam) return null;
  return (await getActiveLeague(activeTeam.id))?.id ?? null;
}

/**
 * The league a league-staff page works on, chosen from the user's own seats
 * by `pickLeagueSeat`. Null when the user holds no league seat.
 */
export async function resolveAdminLeague(
  supabase: Parameters<typeof getActiveTeam>[0],
  db: SupabaseClient,
  userId: string,
  requestedLeagueId?: string | null,
): Promise<AdminLeague | null> {
  const seats = await getLeagueSeatsForUser(db, userId);
  if (seats.length === 0) return null;

  const rememberedLeagueId = readActiveLeagueId();
  // The active team's league only matters when there is a choice to make and
  // neither the request nor the cookie names one of the user's seats.
  const explicitHit =
    seats.length === 1 ||
    seats.some((seat) => seat.id === requestedLeagueId || seat.id === rememberedLeagueId);
  const activeTeamLeagueId = explicitHit ? null : await loadActiveTeamLeagueId(supabase, userId);

  const picked = pickLeagueSeat(seats, { requestedLeagueId, rememberedLeagueId, activeTeamLeagueId });
  if (!picked) return null;

  const access = await getLeagueAccess(picked.id, userId);
  if (!access.isLeagueStaff) return null;
  return { id: picked.id, name: picked.name, isLeagueAdmin: access.isLeagueAdmin, seat: picked };
}

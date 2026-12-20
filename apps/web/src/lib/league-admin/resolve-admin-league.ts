import type { SupabaseClient } from '@supabase/supabase-js';
import { getLeagueSeatsForUser } from '@baseball/database';
import { getActiveLeague } from '@/lib/active-league';
import { getActiveTeam } from '@/lib/active-team';
import { PASSWORD_SETTINGS_PATH } from '@/lib/auth/safe-next-path';
import { getLeagueAccess } from '@/lib/league-access';
import { readActiveLeagueId } from './active-league-cookie';
import { pickAdminSeat, pickLeagueSeat } from './league-seat-picker';

type LeagueSeat = Awaited<ReturnType<typeof getLeagueSeatsForUser>>[number];

export interface AdminLeague {
  id: string;
  name: string;
  isLeagueAdmin: boolean;
  seat: LeagueSeat;
}

const SETUP_PATH = '/league/setup';

function isSetupPath(path: string | null | undefined): boolean {
  return !!path && (path === SETUP_PATH || path.startsWith(`${SETUP_PATH}/`));
}

/**
 * The set-password page is never sent to the wizard: a reset link has already
 * used its one-time token by the time it lands there, so redirecting would
 * leave the user without a way to set the password. Saving it links on to
 * the dashboard, which then sends them through setup.
 */
function isPasswordPath(path: string | null | undefined): boolean {
  return path === PASSWORD_SETTINGS_PATH;
}

/**
 * Pure: whether the app layout sends the user to the setup wizard. Only a
 * user with no team whose one and only league is not set up yet, and never
 * while they are on the wizard already or setting a password (`currentPath`); someone with several
 * leagues picks one from League Admin instead.
 */
export function shouldRedirectToSetup(input: {
  hasActiveTeam: boolean;
  seats: LeagueSeat[];
  currentPath?: string | null;
}): string | null {
  if (isSetupPath(input.currentPath) || isPasswordPath(input.currentPath)) return null;
  if (input.hasActiveTeam || input.seats.length !== 1) return null;
  const [onlySeat] = input.seats;
  if (onlySeat.setup_completed_at) return null;
  return `/league/setup?leagueId=${encodeURIComponent(onlySeat.id)}`;
}

/**
 * Pure: where /dashboard sends a user who holds league seats. With no team of
 * their own (no membership, no entered team) a league admin or manager lands
 * on League Admin and opens a team from there; holding a league seat never
 * makes them a team's coach.
 */
export function leagueStaffLanding(input: {
  hasActiveTeam: boolean;
  seats: LeagueSeat[];
}): '/league/admin' | null {
  if (input.hasActiveTeam || input.seats.length === 0) return null;
  return '/league/admin';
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
 * by `pickLeagueSeat` (`pickAdminSeat` with `preferAdmin`, for admin-only
 * pages). Null when the user holds no league seat.
 */
export async function resolveAdminLeague(
  supabase: Parameters<typeof getActiveTeam>[0],
  db: SupabaseClient,
  userId: string,
  requestedLeagueId?: string | null,
  options: { preferAdmin?: boolean } = {},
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

  const hints = { requestedLeagueId, rememberedLeagueId, activeTeamLeagueId };
  const picked = options.preferAdmin ? pickAdminSeat(seats, hints) : pickLeagueSeat(seats, hints);
  if (!picked) return null;

  const access = await getLeagueAccess(picked.id, userId);
  if (!access.isLeagueStaff) return null;
  return { id: picked.id, name: picked.name, isLeagueAdmin: access.isLeagueAdmin, seat: picked };
}

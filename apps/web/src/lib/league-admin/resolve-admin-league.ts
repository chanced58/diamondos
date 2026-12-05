import type { SupabaseClient } from '@supabase/supabase-js';
import { getLeagueSeatsForUser } from '@baseball/database';
import type { LeagueSummary } from '@baseball/database';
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
 * Pure: like `pickLeagueSeat`, for admin-only pages. When nothing explicitly
 * requested the picked league and it is a manager seat, falls back to the
 * user's first admin seat (seat order). An explicit `?leagueId=` is kept even
 * for a manager seat, so the page refuses it rather than switching leagues.
 */
export function pickAdminSeat(seats: LeagueSeat[], hints: LeagueSeatHints): LeagueSeat | null {
  const picked = pickLeagueSeat(seats, hints);
  if (!picked || picked.role === 'league_admin') return picked;
  if (hints.requestedLeagueId && picked.id === hints.requestedLeagueId) return picked;
  return seats.find((seat) => seat.role === 'league_admin') ?? picked;
}

/**
 * Pure: the league the app sidebar shows (and the switcher marks current).
 * The remembered seat (`active-league-id` cookie, only when the user still
 * holds it), then the active team's league, then the first seat. A seat that
 * is not set up yet is kept, so switching to it never hides the switcher;
 * League Admin sends it to the setup wizard. Null with no seat and no team
 * league.
 */
export function pickSidebarLeague(input: {
  seats: LeagueSeat[];
  rememberedLeagueId: string | null | undefined;
  teamLeague: LeagueSummary | null;
}): LeagueSummary | null {
  const remembered = input.rememberedLeagueId
    ? input.seats.find((seat) => seat.id === input.rememberedLeagueId)
    : undefined;
  return remembered ?? input.teamLeague ?? input.seats[0] ?? null;
}

const SETUP_PATH = '/league/setup';

function isSetupPath(path: string | null | undefined): boolean {
  return !!path && (path === SETUP_PATH || path.startsWith(`${SETUP_PATH}/`));
}

/**
 * Pure: whether the app layout sends the user to the setup wizard. Only a
 * user with no team whose one and only league is not set up yet, and never
 * while they are on the wizard already (`currentPath`); someone with several
 * leagues picks one from League Admin instead.
 */
export function shouldRedirectToSetup(input: {
  hasActiveTeam: boolean;
  seats: LeagueSeat[];
  currentPath?: string | null;
}): string | null {
  if (isSetupPath(input.currentPath)) return null;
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

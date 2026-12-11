/**
 * Pure league seat pickers. Kept apart from `resolve-admin-league.ts`, which
 * reads cookies (`next/headers`), so client code (the sidebar's workspace
 * resolution) can import them.
 */
import type { LeagueSeat } from '@baseball/database';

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

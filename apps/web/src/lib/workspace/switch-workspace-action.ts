'use server';

import { cookies } from 'next/headers';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/stateless-client';
import {
  getLeagueSeatsForUser,
  getOrganizationsForUser,
  getTeamsForUser,
} from '@baseball/database';
import { createServerClient } from '@/lib/supabase/server';
import { ACTIVE_TEAM_COOKIE, isPlatformAdmin } from '@/lib/auth/platform-admin-landing';
import {
  ACTIVE_LEAGUE_COOKIE,
  ACTIVE_WORKSPACE_COOKIE,
  WORKSPACE_COOKIE_MAX_AGE,
  formatWorkspaceCookie,
  isUuid,
  type RememberedWorkspace,
} from './workspace-cookie';
import type { WorkspaceKind } from './workspace-paths';

export type SwitchWorkspaceResult = { ok: true; slug?: string } | { ok: false };

/** Matches the middleware's `active-team-id` cookie. */
const TEAM_COOKIE_MAX_AGE = 60 * 60 * 24 * 30;

const REMEMBERED_COOKIE_OPTIONS = {
  path: '/',
  httpOnly: true,
  sameSite: 'lax',
  maxAge: WORKSPACE_COOKIE_MAX_AGE,
} as const;

type Held =
  | { kind: 'team'; id: string }
  | { kind: 'league'; id: string }
  | { kind: 'organization'; id: string; slug: string };

function serviceClient(): SupabaseClient | null {
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceRoleKey) return null;
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, serviceRoleKey);
}

/**
 * Whether a platform admin may enter the team: they may enter any existing
 * team (`chooseActiveTeam`), so the selector can list one they entered.
 * False for anyone else or an unknown id. A failed team read throws.
 */
async function platformAdminCanEnterTeam(userId: string, teamId: string): Promise<boolean> {
  if (!isUuid(teamId)) return false;
  const db = serviceClient();
  if (!db) {
    console.error(
      `[workspace-switch] service role key missing kind=team id=${teamId} actor=${userId}`,
    );
    return false;
  }
  if (!(await isPlatformAdmin(db, userId))) return false;
  const { data, error } = await db.from('teams').select('id').eq('id', teamId).maybeSingle();
  if (error) throw new Error(`team lookup failed: ${error.message}`);
  return data !== null;
}

/** The workspace when the user holds it, else null. A failed read throws. */
async function findHeld(
  supabase: ReturnType<typeof createServerClient>,
  userId: string,
  kind: WorkspaceKind,
  id: string,
): Promise<Held | null> {
  if (kind === 'team') {
    const memberships = await getTeamsForUser(supabase, userId);
    if (memberships.some((row) => row.teams?.id === id)) return { kind, id };
    return (await platformAdminCanEnterTeam(userId, id)) ? { kind, id } : null;
  }

  const db = serviceClient();
  if (!db) {
    console.error(
      `[workspace-switch] service role key missing kind=${kind} id=${id} actor=${userId}`,
    );
    return null;
  }
  if (kind === 'league') {
    const seats = await getLeagueSeatsForUser(db, userId);
    return seats.some((seat) => seat.id === id) ? { kind, id } : null;
  }
  const organizations = await getOrganizationsForUser(db, userId);
  const organization = organizations.find((org) => org.id === id);
  return organization ? { kind, id, slug: organization.slug } : null;
}

function rememberedFor(held: Held): RememberedWorkspace {
  return held.kind === 'organization'
    ? { kind: 'organization', slug: held.slug }
    : { kind: held.kind };
}

/**
 * Switches the sidebar to a team, league or organization the user holds (a
 * platform admin also any existing team): remembers it in
 * `active-workspace`, plus `active-team-id` for a team and
 * `active-league-id` for a league. Refuses (`ok: false`, no cookie set)
 * anything the user doesn't hold. An organization switch returns its slug so
 * the client can open its page. A failed read throws.
 */
export async function switchWorkspaceAction(input: {
  kind: WorkspaceKind;
  id: string;
}): Promise<SwitchWorkspaceResult> {
  const kind = input?.kind;
  const id = input?.id;
  if (kind !== 'team' && kind !== 'league' && kind !== 'organization') return { ok: false };
  if (typeof id !== 'string' || !id.trim()) return { ok: false };

  const supabase = createServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false };

  let held: Held | null;
  try {
    held = await findHeld(supabase, user.id, kind, id);
  } catch (thrown) {
    console.error(`[workspace-switch] read failed kind=${kind} id=${id} actor=${user.id}:`, thrown);
    throw thrown;
  }
  if (!held) return { ok: false };

  const cookieStore = cookies();
  cookieStore.set(
    ACTIVE_WORKSPACE_COOKIE,
    formatWorkspaceCookie(rememberedFor(held)),
    REMEMBERED_COOKIE_OPTIONS,
  );
  if (held.kind === 'team') {
    cookieStore.set(ACTIVE_TEAM_COOKIE, held.id, {
      path: '/',
      httpOnly: false,
      sameSite: 'lax',
      maxAge: TEAM_COOKIE_MAX_AGE,
    });
    return { ok: true };
  }
  if (held.kind === 'league') {
    cookieStore.set(ACTIVE_LEAGUE_COOKIE, held.id, REMEMBERED_COOKIE_OPTIONS);
    return { ok: true };
  }
  return { ok: true, slug: held.slug };
}

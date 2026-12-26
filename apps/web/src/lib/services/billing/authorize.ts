import type { SupabaseClient } from '@supabase/supabase-js';
import { isHeadCoachOrAdRole, type BillingOwnerType } from '@baseball/shared';
import { isBillingPageOpen } from '@/lib/billing/billing-gate';
import { authorizeOrganizationAdmin, authorizePlatformAdmin } from '../organizations/authorize';
import { serviceError, serviceOk, type ServiceResult } from '../result';

export interface BillingOwner {
  type: BillingOwnerType;
  id: string;
  name: string;
  slug: string | null;
}

export interface BillingAccess {
  owner: BillingOwner;
  /** Platform admins without a seat open the page to look, not to change. */
  readOnly: boolean;
}

const NOT_FOUND = 'Billing not found.';
const FAILED = 'Something went wrong. Please try again.';

/**
 * Who may open a Billing page. Team billing is the head coach and athletic
 * director; organization billing is an organization admin. Platform admins open
 * either, read-only unless they hold the seat. Everyone else gets not_found,
 * and while BILLING_PAGE_ENABLED isn't "true" only platform admins get in. A
 * failed read is `failed`, never access.
 */
export async function authorizeBilling(
  db: SupabaseClient,
  actorUserId: string,
  ref: { type: BillingOwnerType; id: string },
): Promise<ServiceResult<BillingAccess>> {
  const platform = await authorizePlatformAdmin(db, actorUserId);
  if (!platform.ok && platform.code === 'failed') return platform;
  const isPlatformAdmin = platform.ok;
  if (!isPlatformAdmin && !isBillingPageOpen()) return serviceError('not_found', NOT_FOUND);

  return ref.type === 'team'
    ? authorizeTeamBilling(db, actorUserId, ref.id, isPlatformAdmin)
    : authorizeOrganizationBilling(db, actorUserId, ref.id, isPlatformAdmin);
}

async function authorizeTeamBilling(
  db: SupabaseClient,
  actorUserId: string,
  teamId: string,
  isPlatformAdmin: boolean,
): Promise<ServiceResult<BillingAccess>> {
  const [teamRead, seatRead] = await Promise.all([
    db.from('teams').select('id, name').eq('id', teamId).maybeSingle(),
    db
      .from('team_members')
      .select('role')
      .eq('team_id', teamId)
      .eq('user_id', actorUserId)
      .eq('is_active', true)
      .maybeSingle(),
  ]);
  if (teamRead.error || seatRead.error) {
    console.error(`[billing] authorizeBilling team read failed team=${teamId} actor=${actorUserId}:`, teamRead.error ?? seatRead.error);
    return serviceError('failed', FAILED);
  }
  const team = teamRead.data as { id: string; name: string } | null;
  if (!team) return serviceError('not_found', NOT_FOUND);

  const holdsSeat = isHeadCoachOrAdRole((seatRead.data as { role?: string } | null)?.role);
  if (!holdsSeat && !isPlatformAdmin) return serviceError('not_found', NOT_FOUND);
  return serviceOk({ owner: { type: 'team', id: team.id, name: team.name, slug: null }, readOnly: !holdsSeat });
}

async function authorizeOrganizationBilling(
  db: SupabaseClient,
  actorUserId: string,
  organizationId: string,
  isPlatformAdmin: boolean,
): Promise<ServiceResult<BillingAccess>> {
  const seat = await authorizeOrganizationAdmin(db, actorUserId, organizationId);
  if (seat.ok) return serviceOk({ owner: organizationOwner(seat.data.organization), readOnly: false });
  if (seat.code === 'failed') return seat;
  if (!isPlatformAdmin) return serviceError('not_found', NOT_FOUND);

  const lookedUp = await authorizeOrganizationAdmin(db, actorUserId, organizationId, { allowPlatformAdmin: true });
  if (!lookedUp.ok) return lookedUp.code === 'failed' ? lookedUp : serviceError('not_found', NOT_FOUND);
  return serviceOk({ owner: organizationOwner(lookedUp.data.organization), readOnly: true });
}

function organizationOwner(organization: { id: string; name: string; slug: string }): BillingOwner {
  return { type: 'organization', id: organization.id, name: organization.name, slug: organization.slug };
}

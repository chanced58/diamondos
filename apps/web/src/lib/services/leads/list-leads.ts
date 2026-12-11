import type { SupabaseClient } from '@supabase/supabase-js';
import { authorizePlatformAdmin } from '../organizations/authorize';
import { serviceError, serviceOk, type ServiceResult } from '../result';
import { LEAD_PLAN_INTERESTS, type LeadPlanInterest } from '@/lib/leads/lead-input';

/** Leads from the home page form and /contact, newest activity first (`/admin/leads`). Platform admins only. */

export const LEADS_PAGE_SIZE = 200;

export interface LeadRow {
  id: string;
  email: string;
  name: string | null;
  organization: string | null;
  state: string | null;
  planInterest: LeadPlanInterest | null;
  message: string | null;
  createdAt: string;
  updatedAt: string;
}

type DbLead = {
  id: string;
  email: string;
  contact_name: string | null;
  organization: string | null;
  state: string | null;
  plan_interest: string | null;
  message: string | null;
  created_at: string;
  updated_at: string;
};

export async function listLeads(
  db: SupabaseClient,
  actorUserId: string,
  options: { plan?: LeadPlanInterest } = {},
): Promise<ServiceResult<LeadRow[]>> {
  const access = await authorizePlatformAdmin(db, actorUserId);
  if (!access.ok) return access;

  let query = db
    .from('leads')
    .select('id, email, contact_name, organization, state, plan_interest, message, created_at, updated_at')
    .order('updated_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(LEADS_PAGE_SIZE);
  if (options.plan) query = query.eq('plan_interest', options.plan);

  const { data, error } = await query;
  if (error) {
    console.error(`[leads] listLeads failed actor=${actorUserId}:`, error);
    return serviceError('failed', 'Something went wrong. Please try again.');
  }
  return serviceOk(((data ?? []) as DbLead[]).map(toLeadRow));
}

function toLeadRow(row: DbLead): LeadRow {
  const plan = (LEAD_PLAN_INTERESTS as readonly string[]).includes(row.plan_interest ?? '')
    ? (row.plan_interest as LeadPlanInterest)
    : null;
  return {
    id: row.id,
    email: row.email,
    name: row.contact_name,
    organization: row.organization,
    state: row.state,
    planInterest: plan,
    message: row.message,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

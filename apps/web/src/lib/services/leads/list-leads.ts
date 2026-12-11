import type { SupabaseClient } from '@supabase/supabase-js';
import { authorizePlatformAdmin } from '../organizations/authorize';
import { serviceError, serviceOk, type ServiceResult } from '../result';
import { LEAD_PLAN_INTERESTS, type LeadPlanInterest } from '@/lib/leads/lead-input';

/**
 * Leads from the home page form and /contact, newest activity first (`/admin/leads`), each with its
 * follow-up inquiries (repeat /contact submissions, newest first; they never change the lead's own
 * details, since the email isn't verified). Platform admins only.
 */

export const LEADS_PAGE_SIZE = 200;
/** Follow-ups shown per lead; the rest are counted. */
export const LEAD_FOLLOW_UPS_SHOWN = 5;

export interface LeadFollowUp {
  id: string;
  name: string | null;
  organization: string | null;
  state: string | null;
  planInterest: LeadPlanInterest | null;
  message: string | null;
  createdAt: string;
}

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
  /** Newest first, at most `LEAD_FOLLOW_UPS_SHOWN`. */
  followUps: LeadFollowUp[];
  followUpCount: number;
}

type DbInquiry = {
  id: string;
  lead_id: string;
  contact_name: string | null;
  organization: string | null;
  state: string | null;
  plan_interest: string | null;
  message: string | null;
  created_at: string;
};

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

  const failed = (error: unknown): ServiceResult<never> => {
    console.error(`[leads] listLeads failed actor=${actorUserId}:`, error);
    return serviceError('failed', 'Something went wrong. Please try again.');
  };

  let query = db
    .from('leads')
    .select('id, email, contact_name, organization, state, plan_interest, message, created_at, updated_at')
    .order('updated_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(LEADS_PAGE_SIZE);
  if (options.plan) {
    // A lead matches on its own plan or on any follow-up's.
    const { data: asked, error: askedError } = await db
      .from('lead_inquiries')
      .select('lead_id')
      .eq('plan_interest', options.plan);
    if (askedError) return failed(askedError);
    const leadIds = [...new Set(((asked ?? []) as Array<{ lead_id: string }>).map((row) => row.lead_id))];
    query = leadIds.length > 0
      ? query.or(`plan_interest.eq.${options.plan},id.in.(${leadIds.join(',')})`)
      : query.eq('plan_interest', options.plan);
  }

  const { data, error } = await query;
  if (error) return failed(error);
  const leads = (data ?? []) as DbLead[];
  if (leads.length === 0) return serviceOk([]);

  const { data: inquiries, error: inquiriesError } = await db
    .from('lead_inquiries')
    .select('id, lead_id, contact_name, organization, state, plan_interest, message, created_at')
    .in('lead_id', leads.map((lead) => lead.id))
    .order('created_at', { ascending: false });
  if (inquiriesError) return failed(inquiriesError);

  const byLead = new Map<string, DbInquiry[]>();
  for (const inquiry of (inquiries ?? []) as DbInquiry[]) {
    byLead.set(inquiry.lead_id, [...(byLead.get(inquiry.lead_id) ?? []), inquiry]);
  }
  return serviceOk(leads.map((lead) => toLeadRow(lead, byLead.get(lead.id) ?? [])));
}

function knownPlan(value: string | null): LeadPlanInterest | null {
  return (LEAD_PLAN_INTERESTS as readonly string[]).includes(value ?? '') ? (value as LeadPlanInterest) : null;
}

function toFollowUp(row: DbInquiry): LeadFollowUp {
  return {
    id: row.id,
    name: row.contact_name,
    organization: row.organization,
    state: row.state,
    planInterest: knownPlan(row.plan_interest),
    message: row.message,
    createdAt: row.created_at,
  };
}

function toLeadRow(row: DbLead, inquiries: DbInquiry[]): LeadRow {
  return {
    id: row.id,
    email: row.email,
    name: row.contact_name,
    organization: row.organization,
    state: row.state,
    planInterest: knownPlan(row.plan_interest),
    message: row.message,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    followUps: inquiries.slice(0, LEAD_FOLLOW_UPS_SHOWN).map(toFollowUp),
    followUpCount: inquiries.length,
  };
}

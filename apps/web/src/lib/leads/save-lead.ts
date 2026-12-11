import type { SupabaseClient } from '@supabase/supabase-js';
import { LEAD_PLAN_LABELS, type LeadInput } from './lead-input';

export interface SavedLead {
  /** The email already had a lead (the home form's "you're already on the list"). */
  duplicate: boolean;
  /** Whether sales should hear about this submission. */
  notify: boolean;
}

export type SaveLeadResult = { ok: true; data: SavedLead } | { ok: false; error: unknown };

const UNIQUE_VIOLATION = '23505';

/**
 * Stores a lead. A first submission inserts it. A repeat from the same email
 * is a duplicate: the email isn't verified, so it never changes the lead's
 * saved details. From the home form it is dropped; from /contact (it names a
 * plan or leaves a message) it is stored as a follow-up in `lead_inquiries`,
 * moves the lead's `updated_at` (its latest activity) and is worth telling
 * sales about again.
 */
export async function saveLead(db: SupabaseClient, input: LeadInput): Promise<SaveLeadResult> {
  const fields = {
    contact_name: input.name,
    organization: input.organization,
    state: input.state,
    ...(input.plan ? { plan_interest: input.plan } : {}),
    ...(input.message ? { message: input.message } : {}),
  };

  const { error } = await db.from('leads').insert({ email: input.email, ...fields });
  if (!error) return { ok: true, data: { duplicate: false, notify: true } };
  if ((error as { code?: string }).code !== UNIQUE_VIOLATION) return { ok: false, error };

  const fromContactPage = Boolean(input.plan || input.message);
  if (!fromContactPage) return { ok: true, data: { duplicate: true, notify: false } };

  const { data: lead, error: leadError } = await db.from('leads').select('id').eq('email', input.email).maybeSingle();
  if (leadError) return { ok: false, error: leadError };
  if (!lead) return { ok: false, error: new Error(`lead for a duplicate email was not found`) };
  const leadId = (lead as { id: string }).id;

  const { error: inquiryError } = await db.from('lead_inquiries').insert({ lead_id: leadId, ...fields });
  if (inquiryError) return { ok: false, error: inquiryError };

  const { error: touchError } = await db.from('leads').update({ updated_at: new Date().toISOString() }).eq('id', leadId);
  if (touchError) return { ok: false, error: touchError };
  return { ok: true, data: { duplicate: true, notify: true } };
}

/** The sales email's rows, label first. */
export function leadSummaryRows(input: LeadInput, submittedAt: Date): Array<[string, string]> {
  const rows: Array<[string, string]> = [
    ['Name', input.name],
    ['Email', input.email],
    ['Organization', input.organization],
    ['State', input.state],
  ];
  if (input.plan) rows.push(['Plan', LEAD_PLAN_LABELS[input.plan]]);
  if (input.message) rows.push(['Message', input.message]);
  rows.push(['Submitted', submittedAt.toUTCString()]);
  return rows;
}

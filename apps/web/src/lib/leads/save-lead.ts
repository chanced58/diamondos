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
 * Stores a lead. A first submission inserts it; a repeat from the same email
 * is a duplicate, and when it comes from /contact (it names a plan or leaves a
 * message) it updates the lead and is worth telling sales about again.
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

  const { error: updateError } = await db
    .from('leads')
    .update({ ...fields, updated_at: new Date().toISOString() })
    .eq('email', input.email);
  if (updateError) return { ok: false, error: updateError };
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

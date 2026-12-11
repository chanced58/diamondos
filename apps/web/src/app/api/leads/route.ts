import { createClient } from '@supabase/supabase-js';
import { Resend } from 'resend';
import { NextRequest, NextResponse } from 'next/server';
import { leadInputSchema, type LeadInput } from '@/lib/leads/lead-input';
import { leadSummaryRows, saveLead } from '@/lib/leads/save-lead';

const SALES_EMAIL = 'sales@diamondos.app';

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Lead capture endpoint for the home page form and /contact: stores the lead
 * and notifies sales.
 *
 * POST /api/leads
 * Body: { name, email, organization, state, plan?, message?, website? }
 * (`website` is a honeypot: a submission that fills it is accepted and dropped.)
 */
export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
  }

  const parsed = leadInputSchema.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = issue?.path[0];
    const message = issue?.message && issue.message !== 'Required' ? issue.message : `${String(field ?? 'Field')} is required`;
    return NextResponse.json({ error: message }, { status: 400 });
  }
  const input = parsed.data;
  if (input.website) return NextResponse.json({ success: true, duplicate: false });

  // The service role, so RLS never blocks a valid submission regardless of future policy changes.
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !supabaseServiceKey) {
    console.error('[leads] Missing Supabase environment variables');
    return NextResponse.json({ error: 'Server configuration error' }, { status: 500 });
  }
  const db = createClient(supabaseUrl, supabaseServiceKey);

  const saved = await saveLead(db, input);
  if (!saved.ok) {
    console.error('[leads] Supabase write error:', saved.error);
    return NextResponse.json({ error: 'Failed to save' }, { status: 500 });
  }

  if (saved.data.notify) await notifySales(input, saved.data.duplicate);
  return NextResponse.json({ success: true, duplicate: saved.data.duplicate });
}

/** Emails sales (best effort: a failure is logged, never returned to the visitor). */
async function notifySales(input: LeadInput, returning: boolean): Promise<void> {
  if (!process.env.RESEND_API_KEY) {
    console.warn('[leads] RESEND_API_KEY is not set — skipping sales notification email');
    return;
  }
  const rows = leadSummaryRows(input, new Date());
  const intro = input.plan
    ? `${returning ? 'A returning prospect' : 'A new prospect'} asked about DiamondOS plans.`
    : 'A new prospect submitted their info on the DiamondOS landing page.';
  const subjectPrefix = input.plan ? `${returning ? 'Returning lead' : 'New lead'} (${rows.find(([label]) => label === 'Plan')?.[1]})` : 'New lead';

  try {
    const resend = new Resend(process.env.RESEND_API_KEY);
    const { error: sendError } = await resend.emails.send({
      from: 'DiamondOS <noreply@diamondos.app>',
      to: SALES_EMAIL,
      replyTo: input.email,
      subject: `${subjectPrefix}: ${input.name} — ${input.organization} (${input.state})`,
      text: [intro, '', ...rows.map(([label, value]) => `${`${label}:`.padEnd(14)}${value}`)].join('\n'),
      html: `
        <p>${escapeHtml(intro)}</p>
        <table cellpadding="4" style="font-family:sans-serif;font-size:14px;border-collapse:collapse">
          ${rows
            .map(
              ([label, value]) =>
                `<tr><td style="color:#6b7280;padding-right:16px;vertical-align:top">${escapeHtml(label)}</td><td style="white-space:pre-wrap">${
                  label === 'Email' ? `<a href="mailto:${escapeHtml(value)}">${escapeHtml(value)}</a>` : escapeHtml(value)
                }</td></tr>`,
            )
            .join('')}
        </table>
      `,
    });
    if (sendError) console.error('[leads] Resend send error:', sendError);
  } catch (err) {
    console.error('[leads] Unexpected error sending sales notification:', err);
  }
}

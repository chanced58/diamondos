import type { JSX } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/stateless-client';
import { createServerClient } from '@/lib/supabase/server';
import { LEAD_PLAN_INTERESTS, LEAD_PLAN_LABELS, parseLeadPlan } from '@/lib/leads/lead-input';
import { LEADS_PAGE_SIZE, listLeads, type LeadFollowUp, type LeadRow } from '@/lib/services/leads/list-leads';

export const metadata: Metadata = { title: 'Leads — Platform Admin' };
export const dynamic = 'force-dynamic';

function formatDate(iso: string): string {
  return new Date(iso).toISOString().slice(0, 10);
}

/** Names the sender of a follow-up when it doesn't match the lead (the email isn't verified). */
function followUpSender(lead: LeadRow, followUp: LeadFollowUp): string {
  const differs =
    (followUp.name && followUp.name !== lead.name) ||
    (followUp.organization && followUp.organization !== lead.organization);
  if (!differs) return '';
  return ` · from ${followUp.name ?? '—'}${followUp.organization ? `, ${followUp.organization}` : ''}`;
}

export default async function LeadsPage({ searchParams }: { searchParams: { plan?: string | string[] } }): Promise<JSX.Element> {
  const auth = createServerClient();
  const { data: { user } } = await auth.auth.getUser();
  if (!user) redirect('/login');

  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const plan = parseLeadPlan(searchParams.plan);
  const result = await listLeads(db, user.id, { plan });
  if (!result.ok && result.code === 'forbidden') redirect('/admin');

  return (
    <div className="p-8 max-w-6xl">
      <h1 className="text-2xl font-bold text-gray-900 mb-1">Leads</h1>
      <p className="text-gray-500 mb-6">
        People who asked about InningLink on the home page or the contact page, most recent activity first (up to {LEADS_PAGE_SIZE}). A repeat contact-page submission shows as a follow-up and never changes the lead's details.
      </p>

      <div className="flex flex-wrap gap-2 mb-6 text-sm">
        <Link href="/admin/leads" className={`px-3 py-1 rounded-full border ${plan ? 'border-gray-200 text-gray-600' : 'border-gray-900 text-gray-900 font-semibold'}`}>
          All
        </Link>
        {LEAD_PLAN_INTERESTS.map((value) => (
          <Link
            key={value}
            href={`/admin/leads?plan=${value}`}
            className={`px-3 py-1 rounded-full border ${plan === value ? 'border-gray-900 text-gray-900 font-semibold' : 'border-gray-200 text-gray-600'}`}
          >
            {LEAD_PLAN_LABELS[value]}
          </Link>
        ))}
      </div>

      {!result.ok ? (
        <p className="text-red-700">{result.error}</p>
      ) : result.data.length === 0 ? (
        <p className="text-gray-500">No leads yet.</p>
      ) : (
        <div className="bg-white border border-gray-200 rounded-xl overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="bg-gray-50 text-left text-xs font-semibold text-gray-500 uppercase tracking-wide">
              <tr>
                <th className="px-4 py-3">Name</th>
                <th className="px-4 py-3">Organization</th>
                <th className="px-4 py-3">Plan</th>
                <th className="px-4 py-3">Message</th>
                <th className="px-4 py-3">Last contact</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {result.data.map((lead) => (
                <tr key={lead.id} className="align-top">
                  <td className="px-4 py-3">
                    <div className="font-medium text-gray-900">{lead.name ?? '—'}</div>
                    <a href={`mailto:${lead.email}`} className="text-brand-700 hover:underline">{lead.email}</a>
                  </td>
                  <td className="px-4 py-3 text-gray-700">
                    {lead.organization ?? '—'}
                    {lead.state && <span className="text-gray-400"> · {lead.state}</span>}
                  </td>
                  <td className="px-4 py-3 text-gray-700">{lead.planInterest ? LEAD_PLAN_LABELS[lead.planInterest] : '—'}</td>
                  <td className="px-4 py-3 text-gray-700 max-w-md">
                    <div className="whitespace-pre-wrap">{lead.message ?? ''}</div>
                    {lead.followUps.length > 0 && (
                      <ul className="mt-3 space-y-2 border-l-2 border-gray-200 pl-3">
                        {lead.followUps.map((followUp) => (
                          <li key={followUp.id}>
                            <div className="text-xs text-gray-500">
                              Follow-up {formatDate(followUp.createdAt)}
                              {followUp.planInterest && ` · ${LEAD_PLAN_LABELS[followUp.planInterest]}`}
                              {followUpSender(lead, followUp)}
                            </div>
                            {followUp.message && <div className="whitespace-pre-wrap">{followUp.message}</div>}
                          </li>
                        ))}
                        {lead.followUpCount > lead.followUps.length && (
                          <li className="text-xs text-gray-400">
                            and {lead.followUpCount - lead.followUps.length} earlier
                          </li>
                        )}
                      </ul>
                    )}
                  </td>
                  <td className="px-4 py-3 text-gray-500 whitespace-nowrap">
                    {formatDate(lead.updatedAt)}
                    {lead.updatedAt.slice(0, 10) !== lead.createdAt.slice(0, 10) && (
                      <div className="text-xs text-gray-400">first {formatDate(lead.createdAt)}</div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

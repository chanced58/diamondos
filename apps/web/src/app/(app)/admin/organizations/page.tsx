import type { JSX } from 'react';
import { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createClient } from '@supabase/supabase-js';
import { createServerClient } from '@/lib/supabase/server';
import { listOrganizations } from '@/lib/services/organizations/platform-organizations';

export const metadata: Metadata = { title: 'Organizations — Platform Admin' };

const TH = 'px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide';

export default async function PlatformAdminOrganizationsPage(): Promise<JSX.Element> {
  const auth = createServerClient();
  const { data: { user } } = await auth.auth.getUser();
  if (!user) redirect('/login');

  const db = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );

  const { data: profile, error: profileError } = await db
    .from('user_profiles')
    .select('is_platform_admin')
    .eq('id', user.id)
    .maybeSingle();
  if (profileError) {
    console.error(`[admin-organizations] platform admin check failed (list page) user=${user.id}:`, profileError);
    throw new Error('Could not check platform admin access.');
  }

  if (!profile?.is_platform_admin) redirect('/admin');

  const result = await listOrganizations(db, user.id);

  return (
    <div className="p-8 max-w-5xl">
      <div className="flex items-center gap-3 mb-1">
        <Link href="/admin" className="text-sm text-brand-700 hover:underline">
          &larr; Admin
        </Link>
      </div>
      <div className="flex items-center justify-between mt-3 mb-8">
        <h1 className="text-2xl font-bold text-gray-900">Organizations</h1>
        <Link
          href="/admin/organizations/create"
          className="bg-brand-700 text-white text-sm font-semibold px-4 py-2 rounded-lg hover:bg-brand-800 transition-colors"
        >
          + Create organization
        </Link>
      </div>

      {!result.ok ? (
        <p className="text-sm text-red-600">{result.error}</p>
      ) : result.data.length === 0 ? (
        <p className="text-gray-400 text-sm">No organizations yet.</p>
      ) : (
        <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-b border-gray-200">
              <tr>
                <th className={`text-left ${TH}`}>Organization</th>
                <th className={`text-right ${TH}`}>Leagues</th>
                <th className={`text-right ${TH}`}>Admins</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {result.data.map((organization) => (
                <tr key={organization.id} className="hover:bg-gray-50 transition-colors">
                  <td className="px-4 py-3 font-medium text-gray-900">{organization.name}</td>
                  <td className="px-4 py-3 text-right text-gray-600">{organization.leagueCount}</td>
                  <td className="px-4 py-3 text-right text-gray-600">{organization.adminCount}</td>
                  <td className="px-4 py-3 text-right">
                    <Link
                      href={`/admin/organizations/${organization.id}`}
                      className="text-xs text-brand-700 hover:underline"
                    >
                      Manage &rarr;
                    </Link>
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

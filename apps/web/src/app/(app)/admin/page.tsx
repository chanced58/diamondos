import type { JSX } from 'react';
import { Metadata } from 'next';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/stateless-client';
import { createServerClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Admin' };

export default async function AdminPage(): Promise<JSX.Element | null> {
  const auth = createServerClient();
  const { data: { user } } = await auth.auth.getUser();

  if (!user) {
    return (
      <div className="p-8">
        <h1 className="text-2xl font-bold text-gray-900 mb-2">Admin</h1>
        <p className="text-gray-500">Please log in to access the admin panel.</p>
      </div>
    );
  }

  const db = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );

  // Fetch user profile (platform admin flag) and team memberships
  const [profileResult, membershipsResult] = await Promise.all([
    db.from('user_profiles').select('is_platform_admin').eq('id', user.id).single(),
    db
      .from('team_members')
      .select('team_id, role, teams(id, name)')
      .eq('user_id', user.id)
      .eq('is_active', true)
      .in('role', ['head_coach', 'assistant_coach', 'athletic_director']),
  ]);

  const isPlatformAdmin = profileResult.data?.is_platform_admin === true;
  const coachTeams = (membershipsResult.data ?? []).map((m) => {
    const raw = m.teams as unknown;
    const team = (Array.isArray(raw) ? raw[0] : raw) as { id: string; name: string } | null | undefined;
    return { teamId: m.team_id as string, teamName: team?.name ?? 'Unknown team', role: m.role as string };
  });

  // ── Platform admin view ──────────────────────────────────────────────────
  if (isPlatformAdmin) {
    const { count: errorsLast24h, error: errorsCountError } = await db
      .from('app_error_log')
      .select('id', { count: 'exact', head: true })
      .gte('occurred_at', new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString());

    return (
      <div className="p-8 max-w-4xl">
        <h1 className="text-2xl font-bold text-gray-900 mb-1">Platform Admin</h1>
        <p className="text-gray-500 mb-8">Full platform administration access.</p>

        {/* Quick Links */}
        <div>
          <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-4">
            Quick Actions
          </h2>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <Link
              href="/admin/branding"
              className="bg-white border border-gray-200 rounded-xl p-5 hover:border-gray-400 hover:shadow-sm transition-all group"
            >
              <div className="text-2xl mb-2">🎨</div>
              <h3 className="font-semibold text-gray-900 group-hover:text-gray-700 transition-colors">
                Site Branding
              </h3>
              <p className="text-sm text-gray-500 mt-1">Logo, colors, and messaging.</p>
            </Link>

            <Link
              href="/admin/independent-teams"
              className="bg-white border border-gray-200 rounded-xl p-5 hover:border-gray-400 hover:shadow-sm transition-all group"
            >
              <div className="text-2xl mb-2">🏟️</div>
              <h3 className="font-semibold text-gray-900 group-hover:text-gray-700 transition-colors">
                Independent teams
              </h3>
              <p className="text-sm text-gray-500 mt-1">Teams that are not in any league.</p>
            </Link>

            <Link
              href="/admin/users"
              className="bg-white border border-gray-200 rounded-xl p-5 hover:border-gray-400 hover:shadow-sm transition-all group"
            >
              <div className="text-2xl mb-2">👥</div>
              <h3 className="font-semibold text-gray-900 group-hover:text-gray-700 transition-colors">
                All Users
              </h3>
              <p className="text-sm text-gray-500 mt-1">Browse users and their roles.</p>
            </Link>

            <Link
              href="/admin/organizations"
              className="bg-white border border-gray-200 rounded-xl p-5 hover:border-gray-400 hover:shadow-sm transition-all group"
            >
              <div className="text-2xl mb-2">🏛️</div>
              <h3 className="font-semibold text-gray-900 group-hover:text-gray-700 transition-colors">
                Organizations
              </h3>
              <p className="text-sm text-gray-500 mt-1">Leagues, their teams and players.</p>
            </Link>

            <Link
              href="/admin/imports"
              className="bg-white border border-gray-200 rounded-xl p-5 hover:border-gray-400 hover:shadow-sm transition-all group"
            >
              <div className="text-2xl mb-2">📥</div>
              <h3 className="font-semibold text-gray-900 group-hover:text-gray-700 transition-colors">
                Import Data
              </h3>
              <p className="text-sm text-gray-500 mt-1">Import a league&apos;s past seasons from another platform.</p>
            </Link>

            <Link
              href="/admin/create-team"
              className="bg-white border border-gray-200 rounded-xl p-5 hover:border-gray-400 hover:shadow-sm transition-all group"
            >
              <div className="text-2xl mb-2">➕</div>
              <h3 className="font-semibold text-gray-900 group-hover:text-gray-700 transition-colors">
                Create Team
              </h3>
              <p className="text-sm text-gray-500 mt-1">Set up a new team.</p>
            </Link>

            <Link
              href="/admin/billing"
              className="bg-white border border-gray-200 rounded-xl p-5 hover:border-gray-400 hover:shadow-sm transition-all group"
            >
              <div className="text-2xl mb-2">💳</div>
              <h3 className="font-semibold text-gray-900 group-hover:text-gray-700 transition-colors">
                Billing
              </h3>
              <p className="text-sm text-gray-500 mt-1">Manage subscriptions.</p>
            </Link>

            <Link
              href="/admin/plans"
              className="bg-white border border-gray-200 rounded-xl p-5 hover:border-gray-400 hover:shadow-sm transition-all group"
            >
              <div className="text-2xl mb-2">🧩</div>
              <h3 className="font-semibold text-gray-900 group-hover:text-gray-700 transition-colors">
                Plans &amp; features
              </h3>
              <p className="text-sm text-gray-500 mt-1">Which features each plan includes.</p>
            </Link>

            <Link
              href="/admin/search"
              className="bg-white border border-gray-200 rounded-xl p-5 hover:border-gray-400 hover:shadow-sm transition-all group"
            >
              <div className="text-2xl mb-2">🔎</div>
              <h3 className="font-semibold text-gray-900 group-hover:text-gray-700 transition-colors">
                Find a customer
              </h3>
              <p className="text-sm text-gray-500 mt-1">Search and override features.</p>
            </Link>

            <Link
              href="/admin/leads"
              className="bg-white border border-gray-200 rounded-xl p-5 hover:border-gray-400 hover:shadow-sm transition-all group"
            >
              <div className="text-2xl mb-2">📨</div>
              <h3 className="font-semibold text-gray-900 group-hover:text-gray-700 transition-colors">
                Leads
              </h3>
              <p className="text-sm text-gray-500 mt-1">Who asked about plans.</p>
            </Link>

            <Link
              href="/admin/errors"
              className="bg-white border border-gray-200 rounded-xl p-5 hover:border-gray-400 hover:shadow-sm transition-all group"
            >
              <div className="text-2xl mb-2">🐞</div>
              <h3 className="font-semibold text-gray-900 group-hover:text-gray-700 transition-colors">
                Errors
              </h3>
              <p className="text-sm text-gray-500 mt-1">
                {errorsCountError ? '—' : (errorsLast24h ?? 0)} in the last 24 hours.
              </p>
            </Link>

            <Link
              href="/admin/status"
              className="bg-white border border-gray-200 rounded-xl p-5 hover:border-gray-400 hover:shadow-sm transition-all group"
            >
              <div className="text-2xl mb-2">📈</div>
              <h3 className="font-semibold text-gray-900 group-hover:text-gray-700 transition-colors">
                Status
              </h3>
              <p className="text-sm text-gray-500 mt-1">Server and database health.</p>
            </Link>
          </div>
        </div>
      </div>
    );
  }

  // ── Team coach view ──────────────────────────────────────────────────────
  if (coachTeams.length > 0) {
    return (
      <div className="p-8 max-w-2xl">
        <h1 className="text-2xl font-bold text-gray-900 mb-2">Admin</h1>
        <p className="text-gray-500 mb-6">Team administration.</p>

        <div className="space-y-2">
          {coachTeams.map((t) => (
            <a
              key={t.teamId}
              href={`/teams/${t.teamId}/admin`}
              className="flex items-center justify-between bg-white border border-gray-200 rounded-xl px-5 py-4 hover:border-brand-300 hover:shadow-sm transition-all"
            >
              <div>
                <p className="font-semibold text-gray-900">{t.teamName}</p>
                <p className="text-sm text-gray-500 capitalize mt-0.5">
                  {t.role.replace(/_/g, ' ')}
                </p>
              </div>
              <span className="text-brand-700 text-sm">Manage →</span>
            </a>
          ))}
        </div>

        <div className="mt-8">
          <Link
            href="/admin/create-team"
            className="inline-block bg-brand-700 text-white font-semibold px-5 py-2.5 rounded-lg hover:bg-brand-800 transition-colors"
          >
            Create another team
          </Link>
        </div>
      </div>
    );
  }

  // ── Default: no admin role ──────────────────────────────────────────────
  return (
    <div className="p-8">
      <h1 className="text-2xl font-bold text-gray-900 mb-2">Admin</h1>
      <p className="text-gray-500 mb-6">Team administration and settings.</p>
      <Link
        href="/admin/create-team"
        className="inline-block bg-brand-700 text-white font-semibold px-5 py-2.5 rounded-lg hover:bg-brand-800 transition-colors"
      >
        Create a team
      </Link>
    </div>
  );
}

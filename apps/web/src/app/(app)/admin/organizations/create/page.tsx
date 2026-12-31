import type { JSX } from 'react';
import { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/stateless-client';
import { createServerClient } from '@/lib/supabase/server';
import { CreateOrganizationForm } from './create-organization-form';

export const metadata: Metadata = { title: 'Create Organization — Platform Admin' };

export default async function CreateOrganizationPage(): Promise<JSX.Element> {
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
    console.error(`[admin-organizations] platform admin check failed (create page) user=${user.id}:`, profileError);
    throw new Error('Could not check platform admin access.');
  }

  if (!profile?.is_platform_admin) redirect('/admin');

  return (
    <div className="p-8 max-w-lg">
      <div className="flex items-center gap-3 mb-1">
        <Link href="/admin/organizations" className="text-sm text-brand-700 hover:underline">
          &larr; Organizations
        </Link>
      </div>
      <h1 className="text-2xl font-bold text-gray-900 mt-3 mb-2">Create an organization</h1>
      <p className="text-gray-500 mb-8">Group several leagues under one organization with its own admins.</p>
      <div className="bg-white rounded-xl border border-gray-200 p-6">
        <CreateOrganizationForm />
      </div>
    </div>
  );
}

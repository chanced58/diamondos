import { notFound, redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { createServerClient } from '@/lib/supabase/server';
import { resolveVisibility } from '@/lib/league-home/load';
import {
  findLeagueForRegistration,
  loadRegisterForm,
  RegisterPageBody,
} from '@/components/registration/register-page';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Register' };

/**
 * Registration reached from a league. A league in a real organization sends
 * the visitor to the organization's form; one in an automatic organization
 * renders it here.
 */
export default async function LeagueRegisterPage({ params }: { params: { slug: string } }): Promise<JSX.Element> {
  const auth = createServerClient();
  const {
    data: { user },
  } = await auth.auth.getUser();
  const league = await findLeagueForRegistration(params.slug);
  if (!league || resolveVisibility(league.visibility, !!user) === 'blocked' || !league.organizationId) notFound();

  const form = await loadRegisterForm(league.organizationId);
  if (!form) notFound();
  if (!form.organization.autoCreated) redirect(`/o/${form.organization.slug}/register`);
  return <RegisterPageBody form={form} />;
}

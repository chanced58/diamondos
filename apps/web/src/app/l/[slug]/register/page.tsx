import { notFound, redirect } from 'next/navigation';
import type { Metadata } from 'next';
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
 * renders it here. The league's visibility doesn't apply: families register
 * without an account, and the form shows nothing of the league but its name
 * and the registration itself.
 */
export default async function LeagueRegisterPage({ params }: { params: { slug: string } }): Promise<JSX.Element> {
  const league = await findLeagueForRegistration(params.slug);
  if (!league || !league.organizationId) notFound();

  const form = await loadRegisterForm(league.organizationId);
  if (!form) notFound();
  if (!form.organization.autoCreated) redirect(`/o/${form.organization.slug}/register`);
  return <RegisterPageBody form={form} />;
}

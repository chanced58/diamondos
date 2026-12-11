import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { findOrganizationBySlug, loadRegisterForm, RegisterPageBody } from '@/components/registration/register-page';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Register' };

/** Public registration for a real organization; an automatic one has no page (as /o/[slug]). */
export default async function OrganizationRegisterPage({ params }: { params: { slug: string } }): Promise<JSX.Element> {
  const organization = await findOrganizationBySlug(params.slug);
  if (!organization || organization.autoCreated) notFound();
  const form = await loadRegisterForm(organization.id);
  if (!form) notFound();
  return <RegisterPageBody form={form} />;
}

import 'server-only';
import type { JSX } from 'react';
import { createClient } from '@supabase/supabase-js';
import {
  loadPublicRegistrationForm,
  type PublicRegistrationForm,
} from '@/lib/services/registration/public-registration';
import { RegistrationForm } from './RegistrationForm';

function serviceDb() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
}

/** The organization's public form data; null when it doesn't exist. A failed read throws (not a 404). */
export async function loadRegisterForm(organizationId: string): Promise<PublicRegistrationForm | null> {
  const result = await loadPublicRegistrationForm(serviceDb(), organizationId);
  if (result.ok) return result.data;
  if (result.code === 'not_found') return null;
  throw new Error('Failed to load registration. Please try again.');
}

/** An organization looked up by slug, for the register route. */
export async function findOrganizationBySlug(
  slug: string,
): Promise<{ id: string; autoCreated: boolean } | null> {
  const { data, error } = await serviceDb().from('organizations').select('id, auto_created').eq('slug', slug).maybeSingle();
  if (error) throw new Error('Failed to load organization. Please try again.');
  const row = data as { id: string; auto_created: boolean | null } | null;
  return row ? { id: row.id, autoCreated: row.auto_created === true } : null;
}

/** A league's slug lookup: its id, visibility and organization. */
export async function findLeagueForRegistration(
  slug: string,
): Promise<{ name: string; visibility: string; organizationId: string | null } | null> {
  const { data, error } = await serviceDb()
    .from('leagues')
    .select('name, visibility, organization_id')
    .eq('slug', slug)
    .maybeSingle();
  if (error) throw new Error('Failed to load league. Please try again.');
  const row = data as { name: string; visibility: string; organization_id: string | null } | null;
  return row ? { name: row.name, visibility: row.visibility, organizationId: row.organization_id } : null;
}

/**
 * The register link and season for a banner, only while a period is open.
 * A failed read hides the banner rather than the page.
 */
export async function loadRegisterBanner(
  organizationId: string | null | undefined,
  href: string,
): Promise<{ href: string; seasonName: string } | null> {
  if (!organizationId) return null;
  try {
    const form = await loadRegisterForm(organizationId);
    if (!form || form.state !== 'open' || !form.period) return null;
    return { href, seasonName: form.period.seasonName };
  } catch (error) {
    console.error(`[registration] banner read failed organization=${organizationId}:`, error);
    return null;
  }
}

function formatOpening(iso: string, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone }).format(new Date(iso));
  } catch {
    return new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(iso));
  }
}

/** The register page body: the form while open, else why not. */
export function RegisterPageBody({ form }: { form: PublicRegistrationForm }): JSX.Element {
  const { period } = form;
  if (form.state === 'open' && period) {
    return (
      <main className="mx-auto max-w-3xl space-y-6 p-4 md:p-8">
        <header className="space-y-2">
          <p className="text-sm font-semibold text-app-fg-muted">{form.organization.name}</p>
          <h1 className="display text-3xl font-bold">Register for {period.seasonName}</h1>
          {period.introText ? <p className="whitespace-pre-line text-app-fg-muted">{period.introText}</p> : null}
        </header>
        <RegistrationForm form={{ ...form, period }} />
      </main>
    );
  }
  return (
    <main className="mx-auto max-w-3xl space-y-3 p-4 md:p-8">
      <p className="text-sm font-semibold text-app-fg-muted">{form.organization.name}</p>
      <h1 className="display text-3xl font-bold">Registration is closed.</h1>
      {form.state === 'upcoming' && period ? (
        <p className="text-app-fg-muted">
          Registration for {period.seasonName} opens {formatOpening(period.opensAt, period.timeZone)}.
        </p>
      ) : null}
    </main>
  );
}

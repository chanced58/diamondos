import type { JSX } from 'react';
import type { Metadata } from 'next';
import { createServerClient } from '@/lib/supabase/server';
import { PublicFooter, PublicNav } from '@/components/marketing/PublicNav';
import { LEAD_PLAN_LABELS, parseLeadPlan } from '@/lib/leads/lead-input';
import { ContactForm } from './ContactForm';

export const metadata: Metadata = {
  title: 'Contact us — InningLink',
  description: 'Ask about InningLink plans for your team, school or league.',
};

export default async function ContactPage({
  searchParams,
}: {
  searchParams: { plan?: string | string[] };
}): Promise<JSX.Element> {
  const supabase = createServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  const plan = parseLeadPlan(searchParams.plan) ?? null;

  return (
    <div style={{ minHeight: '100vh', background: 'var(--app-bg)', display: 'flex', flexDirection: 'column' }}>
      <PublicNav isLoggedIn={Boolean(user)} />

      <section style={{ padding: '56px 24px 24px' }}>
        <div style={{ maxWidth: 640, margin: '0 auto', textAlign: 'center' }}>
          <div className="eyebrow" style={{ color: 'rgb(var(--dos-fg-turf-700))', marginBottom: 14 }}>Contact us</div>
          <h1 className="display" style={{ fontSize: 'clamp(36px, 5vw, 52px)', letterSpacing: '-0.02em', lineHeight: 1.05, margin: 0 }}>
            {plan && plan !== 'other' ? `Get started with ${LEAD_PLAN_LABELS[plan]}` : 'Bring InningLink to your team'}
          </h1>
          <p style={{ fontSize: 16, color: 'var(--app-fg-muted)', lineHeight: 1.55, margin: '16px auto 0' }}>
            Tell us about your program and we&apos;ll set up your team and plan with you.
          </p>
        </div>
      </section>

      <section style={{ padding: '8px 24px 64px', position: 'relative' }}>
        <div className="card" style={{ maxWidth: 640, margin: '0 auto', padding: 28 }}>
          <ContactForm initialPlan={plan} />
        </div>
      </section>

      <PublicFooter />
    </div>
  );
}

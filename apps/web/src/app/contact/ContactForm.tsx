'use client';

import type { JSX } from 'react';
import { useState } from 'react';
import { LEAD_MESSAGE_MAX, LEAD_PLAN_INTERESTS, LEAD_PLAN_LABELS, type LeadPlanInterest } from '@/lib/leads/lead-input';
import { US_STATES } from '@/lib/leads/us-states';

type FormStatus = 'idle' | 'submitting' | 'sent' | 'error';

const inputClass =
  'w-full border border-gray-300 rounded-lg px-4 py-2.5 text-gray-900 placeholder-gray-400 bg-white focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-transparent text-sm';
const labelClass = 'block text-sm font-medium text-gray-700 mb-1';

/** The /contact form: a lead with the plan the visitor asked about, posted to /api/leads. */
export function ContactForm({ initialPlan }: { initialPlan: LeadPlanInterest | null }): JSX.Element {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [organization, setOrganization] = useState('');
  const [state, setState] = useState('');
  const [plan, setPlan] = useState<LeadPlanInterest>(initialPlan ?? 'other');
  const [message, setMessage] = useState('');
  const [website, setWebsite] = useState('');
  const [status, setStatus] = useState<FormStatus>('idle');
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setStatus('submitting');
    setError(null);
    try {
      const response = await fetch('/api/leads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, email, organization, state, plan, message, website }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null;
        setError(response.status === 400 && body?.error ? body.error : 'Something went wrong. Please try again.');
        setStatus('error');
        return;
      }
      setStatus('sent');
    } catch {
      setError('Something went wrong. Please try again.');
      setStatus('error');
    }
  }

  if (status === 'sent') {
    return (
      <div className="text-center py-6" role="status">
        <p className="text-lg font-semibold text-gray-900">Thanks! We&apos;ll be in touch.</p>
        <p className="text-sm text-gray-500 mt-1">We&apos;ll reach out at {email.trim()} about the {LEAD_PLAN_LABELS[plan]} plan.</p>
      </div>
    );
  }

  const ready = name.trim() && email.trim() && organization.trim() && state;

  return (
    <form onSubmit={handleSubmit} className="space-y-4" noValidate={false}>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="contact-name" className={labelClass}>Your name</label>
          <input id="contact-name" value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} autoComplete="name" className={inputClass} />
        </div>
        <div>
          <label htmlFor="contact-email" className={labelClass}>Email</label>
          <input id="contact-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required maxLength={254} autoComplete="email" className={inputClass} />
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-[1fr_120px]">
        <div>
          <label htmlFor="contact-organization" className={labelClass}>Team, school or league</label>
          <input id="contact-organization" value={organization} onChange={(e) => setOrganization(e.target.value)} required maxLength={160} autoComplete="organization" className={inputClass} />
        </div>
        <div>
          <label htmlFor="contact-state" className={labelClass}>State</label>
          <select id="contact-state" value={state} onChange={(e) => setState(e.target.value)} required className={inputClass}>
            <option value="" disabled>—</option>
            {US_STATES.map((abbreviation) => (
              <option key={abbreviation} value={abbreviation}>{abbreviation}</option>
            ))}
          </select>
        </div>
      </div>
      <div>
        <label htmlFor="contact-plan" className={labelClass}>Plan you&apos;re interested in</label>
        <select id="contact-plan" value={plan} onChange={(e) => setPlan(e.target.value as LeadPlanInterest)} className={inputClass}>
          {LEAD_PLAN_INTERESTS.map((value) => (
            <option key={value} value={value}>{LEAD_PLAN_LABELS[value]}</option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor="contact-message" className={labelClass}>
          Anything we should know? <span className="font-normal text-gray-400">(optional)</span>
        </label>
        <textarea
          id="contact-message"
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          maxLength={LEAD_MESSAGE_MAX}
          rows={4}
          placeholder="How many teams, your level, when your season starts…"
          className={inputClass}
        />
      </div>
      {/* Honeypot: hidden from people, filled by bots; the server drops a submission that has it. */}
      <div aria-hidden="true" style={{ position: 'absolute', left: '-10000px', width: 1, height: 1, overflow: 'hidden' }}>
        <label htmlFor="contact-website">Website</label>
        <input id="contact-website" tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
      </div>

      <button type="submit" disabled={status === 'submitting' || !ready} className="btn btn-turf w-full justify-center disabled:opacity-50">
        {status === 'submitting' ? 'Sending…' : 'Send'}
      </button>
      {error && <p className="text-sm text-red-600 text-center" role="alert">{error}</p>}
      <p className="text-xs text-gray-400 text-center">
        We&apos;ll never sell or share your information. It&apos;s only used to reply to you.
      </p>
    </form>
  );
}

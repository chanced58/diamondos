-- The /contact page (docs/superpowers/specs/2026-12-11-plan-matrix-and-pricing-design.md):
-- a lead can say which plan it is interested in and leave a message, and a
-- repeat submission from the same email updates the lead (updated_at). Platform
-- admins read leads at /admin/leads through the service role; the existing
-- public insert policy is unchanged.

alter table public.leads
  add column if not exists plan_interest text
    check (plan_interest in ('free', 'starter', 'pro', 'league', 'other')),
  add column if not exists message text
    check (char_length(message) <= 2000),
  add column if not exists updated_at timestamptz not null default now();

create index if not exists idx_leads_updated_at on public.leads (updated_at desc);

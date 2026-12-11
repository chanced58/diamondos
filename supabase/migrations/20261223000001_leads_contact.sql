-- The /contact page (docs/superpowers/specs/2026-12-11-plan-matrix-and-pricing-design.md):
-- a lead can say which plan it is interested in and leave a message. Platform
-- admins read leads at /admin/leads through the service role; the existing
-- public insert policy is unchanged.
--
-- The submitted email is not verified, so a repeat submission never changes a
-- lead's saved details: it is stored as its own row in lead_inquiries, and only
-- the lead's updated_at (its latest activity) moves.

alter table public.leads
  add column if not exists plan_interest text
    check (plan_interest in ('free', 'starter', 'pro', 'league', 'other')),
  add column if not exists message text
    check (char_length(message) <= 2000),
  add column if not exists updated_at timestamptz not null default now();

-- Existing leads were last active when they were created, not when this ran.
update public.leads set updated_at = created_at;

create index if not exists idx_leads_updated_at on public.leads (updated_at desc);

create table if not exists public.lead_inquiries (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references public.leads (id) on delete cascade,
  contact_name text,
  organization text,
  state text,
  plan_interest text
    check (plan_interest in ('free', 'starter', 'pro', 'league', 'other')),
  message text
    check (char_length(message) <= 2000),
  created_at timestamptz not null default now()
);

create index if not exists idx_lead_inquiries_lead on public.lead_inquiries (lead_id, created_at desc);
create index if not exists idx_lead_inquiries_plan on public.lead_inquiries (plan_interest);

-- Service role only (the web's /api/leads and /admin/leads).
alter table public.lead_inquiries enable row level security;

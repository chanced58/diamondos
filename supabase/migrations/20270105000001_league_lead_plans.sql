-- League plans a lead can name
-- (docs/superpowers/specs/2026-12-30-four-plan-tiers-design.md).
--
-- LEAD_PLAN_INTERESTS in the web app gains league_starter, league_pro and
-- league_all_star, which the league plans' contact links send. 'league' stays:
-- stored leads use it.

alter table public.leads drop constraint leads_plan_interest_check;
alter table public.lead_inquiries drop constraint lead_inquiries_plan_interest_check;

alter table public.leads add constraint leads_plan_interest_check
  check (plan_interest in ('free', 'starter', 'pro', 'all_star',
                           'league_starter', 'league_pro', 'league_all_star', 'league', 'other'));
alter table public.lead_inquiries add constraint lead_inquiries_plan_interest_check
  check (plan_interest in ('free', 'starter', 'pro', 'all_star',
                           'league_starter', 'league_pro', 'league_all_star', 'league', 'other'));

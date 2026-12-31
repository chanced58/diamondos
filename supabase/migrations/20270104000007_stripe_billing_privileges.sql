-- Checkout metadata may be read/updated by the web service. Reservations and
-- subscription synchronization use their dedicated security-definer RPCs.
revoke all on public.stripe_team_billing from service_role;
grant select, update on public.stripe_team_billing to service_role;

-- The old unguarded plan RPC remains available inside trusted database
-- functions (including the rollback-only review), but real service-role writes
-- must use set_manual_subscription_plan.
revoke execute on function public.set_subscription_plan(text, uuid, public.subscription_tier, public.subscription_status, jsonb, uuid, boolean) from service_role;

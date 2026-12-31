-- Checkout metadata may be read/updated by the web service. Reservations and
-- subscription synchronization use their dedicated security-definer RPCs.
revoke all on public.stripe_team_billing from service_role;
grant select, update on public.stripe_team_billing to service_role;

-- Keep the legacy plan RPC callable during migration-first deployment and web
-- rollback. Revoke service-role execution in a separate post-deploy migration
-- before enabling Stripe; see the team billing runbook.

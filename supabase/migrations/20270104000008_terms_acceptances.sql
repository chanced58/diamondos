-- One immutable receipt per account and edition, shared by web and mobile.
-- When issuing new terms, change the version in the insert policy by migration
-- alongside TERMS_VERSION. Earlier receipts remain readable.
create table public.terms_acceptances (
  user_id uuid not null references auth.users(id) on delete cascade,
  version text not null,
  platform text not null check (platform in ('web', 'mobile')),
  accepted_at timestamptz not null default now(),
  primary key (user_id, version)
);

alter table public.terms_acceptances enable row level security;
revoke all on public.terms_acceptances from public, anon, authenticated;
grant select, insert (user_id, version, platform) on public.terms_acceptances to authenticated;
grant select on public.terms_acceptances to service_role;

create policy "Read own terms receipts" on public.terms_acceptances
  for select to authenticated using (user_id = (select auth.uid()));
create policy "Accept current terms for own account" on public.terms_acceptances
  for insert to authenticated
  with check (user_id = (select auth.uid()) and version = '2027-01-01');

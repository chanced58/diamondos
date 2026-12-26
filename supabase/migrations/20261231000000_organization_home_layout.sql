-- Organization home page layout.
--
-- organizations.home_layout
--     where each section of the organization home page (/o/:slug) sits:
--     {"main": [...], "side": [...]} with section ids in order. Null is the
--     default, one column in the original order. Read through
--     organizationHomeLayout (@baseball/shared), which tolerates anything.
-- organizations_guard_home_layout_update
--     changed only through the service role: organization admins may update
--     their organization row under RLS, and the web service checks the seat
--     and the layout first
--
-- Apply before deploying the web code that reads the column.

alter table public.organizations
  add column home_layout jsonb
    constraint organizations_home_layout_object
      check (home_layout is null or jsonb_typeof(home_layout) = 'object');

comment on column public.organizations.home_layout is
  'Organization home page sections by column: {"main": [...], "side": [...]}. Null = the default layout. Service role only.';

create or replace function public.guard_organization_home_layout_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.home_layout is not distinct from old.home_layout then
    return new;
  end if;
  -- The service role (no auth.uid()) is the only writer.
  if auth.uid() is null then
    return new;
  end if;
  raise exception 'Change the page layout from the organization''s Home page.'
    using errcode = 'P0001', hint = 'home_layout_change_not_allowed';
end;
$$;

comment on function public.guard_organization_home_layout_update() is
  'Trigger function: organizations.home_layout changes only through the service role.';

revoke execute on function public.guard_organization_home_layout_update() from public, anon, authenticated;

create trigger organizations_guard_home_layout_update
  before update of home_layout on public.organizations
  for each row
  execute function public.guard_organization_home_layout_update();

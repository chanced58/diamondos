-- A team's mascot (for example "Huskies"), set with its branding on the team
-- admin page and used on the dashboard and in the AI practice summary.
--
-- It follows the other branding columns (20261222000000): only the service role
-- changes it, so uploadTeamBrandingAction's coach and plan checks hold for it.
--
-- Apply before deploying the web code: every signed-in page reads the column.

alter table public.teams
  add column if not exists mascot text
    constraint teams_mascot_length check (char_length(btrim(mascot)) between 1 and 40);

comment on column public.teams.mascot is
  'The team''s mascot, 1 to 40 characters; null when none is set. Changed only by the service role.';

create or replace function public.guard_team_branding_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.logo_url is not distinct from old.logo_url
     and new.primary_color is not distinct from old.primary_color
     and new.secondary_color is not distinct from old.secondary_color
     and new.mascot is not distinct from old.mascot then
    return new;
  end if;
  -- The service role (no auth.uid()) is the only writer: the web action checks
  -- the coach seat and the team's Custom branding feature first.
  if auth.uid() is null then
    return new;
  end if;
  raise exception 'Change team branding from the team admin page.'
    using errcode = 'P0001', hint = 'team_branding_change_not_allowed';
end;
$$;

comment on function public.guard_team_branding_update() is
  'Trigger function: teams.logo_url, primary_color, secondary_color and mascot change only through the service role.';

drop trigger if exists teams_guard_branding_update on public.teams;
create trigger teams_guard_branding_update
  before update of logo_url, primary_color, secondary_color, mascot on public.teams
  for each row
  execute function public.guard_team_branding_update();

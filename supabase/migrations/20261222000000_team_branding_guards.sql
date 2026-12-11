-- Team branding: database and storage write guards.
--
-- Custom branding is a plan feature (Feature.CUSTOM_BRANDING, resolved with
-- overrides by resolve_entity_features). The web's uploadTeamBrandingAction
-- checks the coach seat and the feature, then writes with the service role. The
-- database let signed-in users around that check:
--
-- 1) teams.logo_url / primary_color / secondary_color now change only through
--    the service role. RLS (`coaches_update_team`) lets a team's coaches update
--    the row, and Postgres has no column-level RLS, so a trigger refuses a
--    signed-in caller who changes any of the three columns (HINT
--    `team_branding_change_not_allowed`). Other coach edits to `teams` are
--    unaffected. No client writes these columns today.
--
-- 2) The `team-logos` bucket loses its insert and update policies for the
--    `authenticated` role. They let any signed-in user write any team's logo
--    object; the action uploads with the service role, which RLS doesn't
--    restrict. The bucket stays public for reads.
--
-- Apply with the web code that gates branding on the feature (PR #326).

-- 1) Branding columns ---------------------------------------------------------
create or replace function public.guard_team_branding_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.logo_url is not distinct from old.logo_url
     and new.primary_color is not distinct from old.primary_color
     and new.secondary_color is not distinct from old.secondary_color then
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
  'Trigger function: teams.logo_url, primary_color and secondary_color change only through the service role.';

drop trigger if exists teams_guard_branding_update on public.teams;
create trigger teams_guard_branding_update
  before update of logo_url, primary_color, secondary_color on public.teams
  for each row
  execute function public.guard_team_branding_update();

-- 2) Logo objects -------------------------------------------------------------
drop policy if exists "authenticated users can upload team logos" on storage.objects;
drop policy if exists "authenticated users can update team logos" on storage.objects;

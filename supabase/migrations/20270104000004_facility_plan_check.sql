-- Facilities are included from the Starter plan
-- (docs/superpowers/specs/2026-12-30-four-plan-tiers-design.md, "Facilities").
--
-- Coaches may write `facilities` and `facility_bookings` directly under RLS, so
-- BEFORE triggers refuse a new or changed row for a team without the
-- `facilities` feature (P0001, HINT `facilities_not_in_plan`; the message is
-- shown as written), whoever writes it.
--
-- Deleting stays allowed on every plan, and rows are kept through a downgrade.
-- The update triggers list only the columns a person edits, so the writes the
-- database makes by itself are never refused: deleting an account sets
-- `created_by` to null (a foreign key's `on delete set null`, which is an
-- UPDATE), and `updated_at` is stamped by the touch triggers. Cascades from
-- deleting a team, a facility or a practice are deletes, which no trigger here
-- watches. A new column a person can edit belongs in these lists.

create or replace function private.require_facilities(p_team_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.team_has_feature(p_team_id, 'facilities') then
    raise exception 'This team''s plan doesn''t include Facilities.'
      using errcode = 'P0001', hint = 'facilities_not_in_plan';
  end if;
end;
$$;

comment on function private.require_facilities(uuid) is
  'Refuses (HINT facilities_not_in_plan) a team whose effective features lack facilities.';

revoke execute on function private.require_facilities(uuid) from public, anon, authenticated;

create or replace function private.guard_facility_plan()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_facilities(new.team_id);
  return new;
end;
$$;

comment on function private.guard_facility_plan() is
  'Trigger function: refuses a new or changed facility for a team whose plan lacks facilities.';

revoke execute on function private.guard_facility_plan() from public, anon, authenticated;

-- A booking's team is its facility's.
create or replace function private.guard_facility_booking_plan()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_team_id uuid;
begin
  select f.team_id into v_team_id from public.facilities f where f.id = new.facility_id;
  -- No such facility: the foreign key (or not-null) refuses the row itself.
  if found then
    perform private.require_facilities(v_team_id);
  end if;
  return new;
end;
$$;

comment on function private.guard_facility_booking_plan() is
  'Trigger function: refuses a new or changed booking of a facility whose team''s plan lacks facilities.';

revoke execute on function private.guard_facility_booking_plan() from public, anon, authenticated;

drop trigger if exists facilities_guard_plan on public.facilities;
create trigger facilities_guard_plan
  before insert or update of team_id, name, kind, capacity, notes, is_active on public.facilities
  for each row
  execute function private.guard_facility_plan();

drop trigger if exists facility_bookings_guard_plan on public.facility_bookings;
create trigger facility_bookings_guard_plan
  before insert or update of facility_id, starts_at, ends_at, practice_id, title, notes on public.facility_bookings
  for each row
  execute function private.guard_facility_booking_plan();

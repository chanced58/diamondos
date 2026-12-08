-- Organization home page: writes that must not race other admins.
--
-- 1) set_organization_home_league_hidden hides or shows a league on its
--    organization's home page while holding the league row's lock, so the
--    check that the league belongs to the organization and the write happen
--    together: a league moving to another organization at the same moment
--    waits (or is seen as moved), and an earlier organization can no longer
--    overwrite the hidden row its new organization wrote.
-- 2) insert_organization_promotion adds an organization announcement or
--    sponsor ad last in order, refusing past the limit (HINT
--    promotion_limit_reached), under the same per-organization, per-kind
--    advisory lock as move_organization_promotion, so two admins adding at
--    once can neither pass the limit nor share a position.
--
-- Both are service role only. Apply before deploying the web code that calls them.

-- 1) Hide or show a league ------------------------------------------------------
create or replace function public.set_organization_home_league_hidden(
  p_organization_id uuid,
  p_league_id uuid,
  p_hidden boolean,
  p_actor uuid
)
returns boolean
language plpgsql
set search_path = ''
as $$
begin
  -- A move takes a stronger lock on this row, so it waits for us (or we see its result).
  perform 1 from public.leagues
   where id = p_league_id and organization_id = p_organization_id
   for share;
  if not found then
    return false;
  end if;

  if p_hidden then
    insert into public.organization_home_hidden_leagues (league_id, organization_id, hidden_by)
    values (p_league_id, p_organization_id, p_actor)
    on conflict (league_id) do update
      set organization_id = excluded.organization_id,
          hidden_by = excluded.hidden_by,
          created_at = now();
  else
    delete from public.organization_home_hidden_leagues
     where league_id = p_league_id and organization_id = p_organization_id;
  end if;
  return true;
end;
$$;

comment on function public.set_organization_home_league_hidden(uuid, uuid, boolean, uuid) is
  'Hides (or shows) a league on its organization''s home page, under the league row''s lock. '
  'False when the league is not in the organization. Service role only.';

revoke all on function public.set_organization_home_league_hidden(uuid, uuid, boolean, uuid) from public, anon, authenticated;
grant execute on function public.set_organization_home_league_hidden(uuid, uuid, boolean, uuid) to service_role;

-- 2) Add an announcement or sponsor ad ----------------------------------------------
create or replace function public.insert_organization_promotion(
  p_kind text,
  p_organization_id uuid,
  p_fields jsonb,
  p_max integer,
  p_actor uuid
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_table text;
  v_count integer;
  v_sort integer;
  v_id uuid;
begin
  v_table := case p_kind
    when 'announcements' then 'organization_announcements'
    when 'sponsorAds' then 'organization_sponsor_ads'
  end;
  if v_table is null then
    raise exception 'Unknown promotion kind.'
      using errcode = '22023', hint = 'invalid_promotion_kind';
  end if;

  -- The lock move_organization_promotion takes: one add or move at a time per organization and kind.
  perform pg_advisory_xact_lock(hashtextextended('organization_promotion:' || v_table || ':' || p_organization_id::text, 0));

  execute format(
    'select count(*)::integer, coalesce(max(sort_order) + 1, 0) from public.%I where organization_id = $1',
    v_table
  ) into v_count, v_sort using p_organization_id;
  if v_count >= p_max then
    raise exception 'The organization already has the most items of this kind.'
      using errcode = 'P0001', hint = 'promotion_limit_reached';
  end if;

  -- The caller's columns, with the ones this function owns set last so they win.
  v_id := gen_random_uuid();
  execute format(
    'insert into public.%I select * from jsonb_populate_record(null::public.%I, $1) returning id',
    v_table,
    v_table
  ) into v_id using p_fields || jsonb_build_object(
    'id', v_id,
    'organization_id', p_organization_id,
    'sort_order', v_sort,
    'created_by', p_actor,
    'created_at', now(),
    'updated_at', now()
  );
  return v_id;
end;
$$;

comment on function public.insert_organization_promotion(text, uuid, jsonb, integer, uuid) is
  'Adds an organization announcement or sponsor ad last in order, refusing past p_max (HINT promotion_limit_reached), '
  'under the per-organization, per-kind lock move_organization_promotion takes. Service role only.';

revoke all on function public.insert_organization_promotion(text, uuid, jsonb, integer, uuid) from public, anon, authenticated;
grant execute on function public.insert_organization_promotion(text, uuid, jsonb, integer, uuid) to service_role;

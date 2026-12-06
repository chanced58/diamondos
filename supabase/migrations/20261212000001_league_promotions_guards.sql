-- League announcements and sponsor ads: database-side guards.
--
-- 1) leagues.announcements_display / sponsor_ads_display change only through
--    the service role. RLS lets any league staff (managers included) update
--    their league row, and Postgres has no column-level RLS, so a trigger
--    refuses a signed-in caller who changes either column. The web service
--    (setLeaguePromotionDisplay) checks the league admin seat and the plan
--    before writing with the service role. Other staff edits to `leagues`
--    are unaffected.
--
-- 2) move_league_promotion reorders a league's announcements or sponsor ads
--    in one transaction, holding an advisory lock per league and kind so
--    concurrent moves run one after another and never leave two items in one
--    position. Service role only.
--
-- Apply before deploying the web code that calls move_league_promotion.

-- 1) Display columns ----------------------------------------------------------
create or replace function public.guard_league_promotion_display_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.announcements_display is not distinct from old.announcements_display
     and new.sponsor_ads_display is not distinct from old.sponsor_ads_display then
    return new;
  end if;
  -- The service role (no auth.uid()) is the only writer: the web service
  -- checks the league admin seat and the plan first.
  if auth.uid() is null then
    return new;
  end if;
  raise exception 'Change how announcements and sponsor ads show from the Announcements & sponsors page.'
    using errcode = 'P0001', hint = 'promotion_display_change_not_allowed';
end;
$$;

comment on function public.guard_league_promotion_display_update() is
  'Trigger function: leagues.announcements_display and sponsor_ads_display change only through the service role.';

drop trigger if exists leagues_guard_promotion_display_update on public.leagues;
create trigger leagues_guard_promotion_display_update
  before update of announcements_display, sponsor_ads_display on public.leagues
  for each row
  execute function public.guard_league_promotion_display_update();

-- 2) Atomic reorder -----------------------------------------------------------
create or replace function public.move_league_promotion(
  p_kind text,
  p_league_id uuid,
  p_id uuid,
  p_direction text
)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_table text;
  v_ids uuid[];
  v_from integer;
  v_to integer;
  v_swap uuid;
begin
  v_table := case p_kind
    when 'announcements' then 'league_announcements'
    when 'sponsorAds' then 'league_sponsor_ads'
  end;
  if v_table is null or p_direction is null or p_direction not in ('up', 'down') then
    raise exception 'Unknown promotion kind or direction.'
      using errcode = '22023', hint = 'invalid_promotion_move';
  end if;

  -- One move at a time per league and kind; released at the end of the transaction.
  perform pg_advisory_xact_lock(hashtextextended('league_promotion:' || v_table || ':' || p_league_id::text, 0));

  execute format(
    'select array_agg(id order by sort_order, created_at, id) from public.%I where league_id = $1',
    v_table
  ) into v_ids using p_league_id;

  v_from := array_position(v_ids, p_id);
  if v_from is null then
    return false;
  end if;

  v_to := case p_direction when 'up' then v_from - 1 else v_from + 1 end;
  if v_to between 1 and cardinality(v_ids) then
    v_swap := v_ids[v_from];
    v_ids[v_from] := v_ids[v_to];
    v_ids[v_to] := v_swap;
  end if;

  -- Renumber the whole list 0..n-1 in one statement.
  execute format(
    'update public.%I t set sort_order = (o.ordinality - 1)::integer
       from unnest($1::uuid[]) with ordinality as o(id, ordinality)
      where t.id = o.id and t.league_id = $2 and t.sort_order is distinct from (o.ordinality - 1)::integer',
    v_table
  ) using v_ids, p_league_id;

  return true;
end;
$$;

comment on function public.move_league_promotion(text, uuid, uuid, text) is
  'Moves a league announcement or sponsor ad up or down and renumbers the list, one move at a time per league and kind. '
  'False when the league has no such item. Service role only.';

revoke all on function public.move_league_promotion(text, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.move_league_promotion(text, uuid, uuid, text) to service_role;

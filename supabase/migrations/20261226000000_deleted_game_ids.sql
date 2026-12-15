-- Which of these game ids no longer exist at all.
--
-- The mobile sync removes games from the device when they leave the
-- account's view, but RLS hides a deleted game and a game the user can no
-- longer see (a team they left, a lost league staff seat) the same way. A
-- deleted game's unsent plays can never upload and may go with it; a hidden
-- game's must stay on the device until access returns. This answers only
-- "does a games row with this id exist", for ids the caller already holds,
-- so it reveals nothing about any game's content. Random UUIDs make guessing
-- ids pointless.

create or replace function public.deleted_game_ids(p_game_ids uuid[])
returns setof uuid
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if coalesce(cardinality(p_game_ids), 0) > 1000 then
    raise exception 'Ask about at most 1000 games at a time'
      using errcode = '22023', hint = 'too_many_game_ids';
  end if;

  return query
    select distinct requested.id
    from unnest(coalesce(p_game_ids, '{}'::uuid[])) as requested(id)
    where requested.id is not null
      and not exists (select 1 from public.games g where g.id = requested.id);
end;
$$;

comment on function public.deleted_game_ids(uuid[]) is
  'Mobile sync: which of the given game ids have no games row. Existence only, at most 1000 ids.';

revoke all on function public.deleted_game_ids(uuid[]) from public, anon;
grant execute on function public.deleted_game_ids(uuid[]) to authenticated, service_role;

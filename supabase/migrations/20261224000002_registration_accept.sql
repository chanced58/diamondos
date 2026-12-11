-- Rec league registration: accepting a registration and suggesting the
-- returning player it may be.
--
-- registration_match_candidates(ids)   for each registration, up to five players
--                                      with the same first and last name (case,
--                                      accents and outer spaces ignored), the same
--                                      birthdate or none on file, tied to the
--                                      organization of the registration's league
--                                      (registered in one of its leagues or on one's
--                                      imported history), and that accept would
--                                      take (registration_match_refusal is null);
--                                      team_name is the spot accept would end
-- accept_registration(...)             turns a pending registration into a free
--                                      agent of its league: a new player, or the
--                                      matched returning player, whose last team
--                                      spot ends (a release) and who is registered
--                                      in the league, kept if already there
--
-- A matched record may now be registered in several leagues of one
-- organization (a child moving up from 10U to 12U keeps one record), never in
-- leagues of two organizations, and is never taken off a team outside the
-- organization: a record on another organization's team or on a team in none
-- of the organization's leagues (an independent team, or one that left) is
-- refused. A record combined into another player for all seasons in a league
-- of the organization is refused too, so its stats don't split again.
-- fn_register_historical_league_player keeps its
-- one-league rule. league_players_name_managed gives no league the name of a
-- record registered in two leagues, so a shared record is renamed by none.
--
-- The organization is the registration's league's current one. Both functions
-- are service role only: the web service authorizes the admin (platform
-- admins included) and passes them as p_actor.
--
-- Apply after 20261224000001 and before deploying the web code that calls them.

-- 1) Tied to an organization -------------------------------------------------------
-- Registered in a league of the organization, or on the imported history of one.
create or replace function private.player_tied_to_organization(
  p_player_id uuid,
  p_organization_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
           select 1
             from public.league_players lp
             join public.leagues l on l.id = lp.league_id
            where lp.player_id = p_player_id
              and l.organization_id = p_organization_id)
      or exists (
           select 1
             from public.historical_player_game_stats h
             join public.leagues l on l.id = h.league_id
            where h.player_id = p_player_id
              and l.organization_id = p_organization_id);
$$;

revoke execute on function private.player_tied_to_organization(uuid, uuid) from public, anon, authenticated;

-- 2) Why a record can't be matched -------------------------------------------------
-- The HINT accept_registration refuses the record with, or null when it may be
-- matched (an in-progress game aside, which passes). Candidates are only records
-- with null, so every suggestion can be accepted. The record's teams are its
-- players.team_id and its active memberships' teams.
create or replace function private.registration_match_refusal(
  p_player_id uuid,
  p_organization_id uuid
)
returns text
language sql
stable
security definer
set search_path = public
as $$
  with player_teams as (
    select p.team_id
      from public.players p
     where p.id = p_player_id and p.team_id is not null
    union
    select m.team_id
      from public.player_team_memberships m
     where m.player_id = p_player_id and m.is_active
  )
  select case
    when not exists (select 1 from public.players where id = p_player_id)
      then 'player_not_found'
    when (select is_guest_only from public.players where id = p_player_id)
      then 'registration_match_guest'
    when exists (
           select 1
             from public.league_players lp
             join public.leagues l on l.id = lp.league_id
            where lp.player_id = p_player_id
              and l.organization_id <> p_organization_id)
      or exists (
           select 1
             from player_teams pt
             join public.league_members lm on lm.team_id = pt.team_id and lm.is_active
             join public.leagues l on l.id = lm.league_id
            where l.organization_id <> p_organization_id)
      then 'player_in_other_organization'
    when exists (
           select 1
             from player_teams pt
            where not exists (
                    select 1
                      from public.league_members lm
                      join public.leagues l on l.id = lm.league_id
                     where lm.team_id = pt.team_id
                       and lm.is_active
                       and l.organization_id = p_organization_id))
      then 'player_on_team_outside_organization'
    when not private.player_tied_to_organization(p_player_id, p_organization_id)
      then 'player_not_in_organization'
    when exists (
           select 1
             from public.league_player_merges lpm
             join public.leagues l on l.id = lpm.league_id
            where lpm.source_player_id = p_player_id
              and lpm.seasons is null
              and lpm.undone_at is null
              and l.organization_id = p_organization_id)
      then 'player_combined_away'
  end;
$$;

revoke execute on function private.registration_match_refusal(uuid, uuid) from public, anon, authenticated;

-- 3) Match candidates --------------------------------------------------------------
-- The pool is the players tied to the registrations' organizations (registered in
-- one of their leagues or on one's imported history), normalized once; only those
-- are compared by name, never the whole players table.
create or replace function public.registration_match_candidates(p_registration_ids uuid[])
returns table (
  registration_id uuid,
  player_id uuid,
  first_name text,
  last_name text,
  date_of_birth date,
  same_birthdate boolean,
  league_name text,
  team_name text
)
language sql
stable
security definer
set search_path = public
as $$
  with regs as (
    select r.id,
           r.date_of_birth,
           lower(extensions.unaccent(btrim(r.first_name))) as first_key,
           lower(extensions.unaccent(btrim(r.last_name))) as last_key,
           l.organization_id
      from public.registrations r
      join public.registration_period_leagues pl on pl.id = r.period_league_id
      join public.leagues l on l.id = pl.league_id
     where r.id = any (p_registration_ids)
  ),
  tied as (
    select l.organization_id, lp.player_id
      from public.league_players lp
      join public.leagues l on l.id = lp.league_id
     where l.organization_id in (select organization_id from regs)
    union
    select l.organization_id, h.player_id
      from public.historical_player_game_stats h
      join public.leagues l on l.id = h.league_id
     where l.organization_id in (select organization_id from regs)
       and h.player_id is not null
  ),
  pool as (
    select t.organization_id,
           p.id,
           p.first_name,
           p.last_name,
           p.date_of_birth,
           p.team_id,
           lower(extensions.unaccent(btrim(p.first_name))) as first_key,
           lower(extensions.unaccent(btrim(p.last_name))) as last_key
      from tied t
      join public.players p on p.id = t.player_id
     where not p.is_guest_only
  )
  select reg.id,
         c.id,
         c.first_name,
         c.last_name,
         c.date_of_birth,
         c.same_birthdate,
         coalesce(
           (select l.name
              from public.league_players lp
              join public.leagues l on l.id = lp.league_id
             where lp.player_id = c.id
               and l.organization_id = reg.organization_id
             order by lp.registered_at desc, l.name, l.id
             limit 1),
           (select l.name
              from public.historical_player_game_stats h
              join public.leagues l on l.id = h.league_id
             where h.player_id = c.id
               and l.organization_id = reg.organization_id
             order by h.season_year desc, l.name, l.id
             limit 1)),
         c.team_name
    from regs reg
    cross join lateral (
      select p.id,
             p.first_name,
             p.last_name,
             p.date_of_birth,
             p.date_of_birth is not null as same_birthdate,
             -- The spot accept would end: players.team_id, else the newest active membership.
             coalesce(
               (select t.name from public.teams t where t.id = p.team_id),
               (select t.name
                  from public.player_team_memberships m
                  join public.teams t on t.id = m.team_id
                 where m.player_id = p.id and m.is_active
                 order by m.joined_at desc, m.id
                 limit 1)) as team_name
        from pool p
       where p.organization_id = reg.organization_id
         and (p.date_of_birth = reg.date_of_birth or p.date_of_birth is null)
         and p.first_key = reg.first_key
         and p.last_key = reg.last_key
         and private.registration_match_refusal(p.id, reg.organization_id) is null
       order by (p.date_of_birth is not null) desc, lower(p.last_name), lower(p.first_name), p.id
       limit 5
    ) c
   order by reg.id, c.same_birthdate desc, lower(c.last_name), lower(c.first_name), c.id;
$$;

comment on function public.registration_match_candidates(uuid[]) is
  'For each registration, up to five players who may be the same child: same first and last name (case, accents '
  'and outer spaces ignored), the same birthdate or none on file, not guest-only, registered in a league of '
  'the registration''s league''s organization or on one''s imported history, and that accept_registration would '
  'take: none registered in or on a team of another organization''s league, on a team outside the organization, '
  'or combined into another player for all seasons there. Same-birthdate candidates first. Only players tied to '
  'the organization are compared. league_name is one such league (newest registration, else newest imported '
  'season); team_name the team accept would end the spot on (players.team_id, else the newest active '
  'membership). Service role only.';

revoke all on function public.registration_match_candidates(uuid[]) from public, anon, authenticated;
grant execute on function public.registration_match_candidates(uuid[]) to service_role;

-- 4) Accept ------------------------------------------------------------------------
create or replace function public.accept_registration(
  p_registration_id uuid,
  p_player_id uuid,
  p_actor uuid,
  p_expected_updated_at timestamptz
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_registration public.registrations%rowtype;
  v_league_id uuid;
  v_organization_id uuid;
  v_player public.players%rowtype;
  v_old_team_id uuid;
  v_release_league_id uuid;
  v_refusal text;
begin
  -- 1) The registration, locked, as the admin saw it and still undecided.
  select * into v_registration
    from public.registrations where id = p_registration_id
    for update;
  if not found then
    raise exception 'This registration doesn''t exist.'
      using errcode = 'P0001', hint = 'registration_not_found';
  end if;
  if v_registration.updated_at is distinct from p_expected_updated_at then
    raise exception 'This registration changed since it was opened.'
      using errcode = 'P0001', hint = 'registration_changed';
  end if;
  if v_registration.status <> 'pending' then
    raise exception 'This registration was already decided.'
      using errcode = 'P0001', hint = 'registration_not_pending';
  end if;

  select pl.league_id, l.organization_id into v_league_id, v_organization_id
    from public.registration_period_leagues pl
    join public.leagues l on l.id = pl.league_id
   where pl.id = v_registration.period_league_id;

  if p_player_id is null then
    -- 2) A new player: a free agent of the league.
    insert into public.players (team_id, first_name, last_name, date_of_birth, is_active)
    values (null, btrim(v_registration.first_name), btrim(v_registration.last_name),
            v_registration.date_of_birth, true)
    returning * into v_player;

    insert into public.league_players (league_id, player_id, registered_by)
    values (v_league_id, v_player.id, p_actor);
  else
    -- 3) A returning player, locked so two accepts of one record run one at a time.
    select * into v_player from public.players where id = p_player_id for update;
    if not found then
      raise exception 'This player doesn''t exist.'
        using errcode = 'P0001', hint = 'player_not_found';
    end if;
    v_refusal := private.registration_match_refusal(p_player_id, v_organization_id);
    if v_refusal = 'registration_match_guest' then
      raise exception 'A guest-only player can''t be matched.'
        using errcode = 'P0001', hint = v_refusal;
    elsif v_refusal = 'player_in_other_organization' then
      raise exception 'This player belongs to a league outside this organization.'
        using errcode = 'P0001', hint = v_refusal;
    elsif v_refusal = 'player_on_team_outside_organization' then
      raise exception 'This player is on a team outside this organization.'
        using errcode = 'P0001', hint = v_refusal;
    elsif v_refusal = 'player_not_in_organization' then
      raise exception 'This player isn''t in any league of this organization.'
        using errcode = 'P0001', hint = v_refusal;
    elsif v_refusal = 'player_combined_away' then
      raise exception 'This player was combined into another player.'
        using errcode = 'P0001', hint = v_refusal;
    elsif v_refusal is not null then
      raise exception 'This player can''t be matched.'
        using errcode = 'P0001', hint = v_refusal;
    end if;
    if exists (
      select 1
        from public.game_lineups gl
        join public.games g on g.id = gl.game_id
       where gl.player_id = p_player_id
         and g.status = 'in_progress'
    ) then
      raise exception 'This player is in a game in progress.'
        using errcode = 'P0001', hint = 'player_in_progress_game';
    end if;

    -- Last season's team spot ends, as fn_release_player ends one. Every team the
    -- record is on is in a league of this organization (checked above).
    v_old_team_id := v_player.team_id;
    if v_old_team_id is null then
      select m.team_id into v_old_team_id
        from public.player_team_memberships m
       where m.player_id = p_player_id and m.is_active
       order by m.joined_at desc, m.id
       limit 1;
    end if;

    if v_old_team_id is not null then
      update public.player_team_memberships
         set is_active = false,
             left_at = now(),
             transfer_reason = 'registration'
       where player_id = p_player_id
         and is_active;

      -- Logged in a league of this organization the old team is in.
      select lm.league_id into v_release_league_id
        from public.league_members lm
        join public.leagues l on l.id = lm.league_id
       where lm.team_id = v_old_team_id
         and lm.is_active
         and l.organization_id = v_organization_id
       order by l.name, l.id
       limit 1;

      insert into public.player_transfers (
        player_id, from_team_id, to_team_id, reason, initiated_by, league_id, transfer_type
      )
      values (
        p_player_id, v_old_team_id, null, 'New season registration', p_actor,
        v_release_league_id, 'release'
      );
    end if;

    update public.players
       set team_id = null,
           is_active = true,
           date_of_birth = coalesce(date_of_birth, v_registration.date_of_birth)
     where id = p_player_id;

    insert into public.league_players (league_id, player_id, registered_by)
    values (v_league_id, p_player_id, p_actor)
    on conflict (league_id, player_id) do nothing;
  end if;

  -- 4) The decision.
  update public.registrations
     set status = 'accepted',
         player_id = v_player.id,
         decided_by = p_actor,
         decided_at = now()
   where id = p_registration_id;

  return v_player.id;
end;
$$;

comment on function public.accept_registration(uuid, uuid, uuid, timestamptz) is
  'Accepts a pending registration as a free agent of its league: p_player_id null creates the player; a matched '
  'player ends any team spot (a release logged in the old team''s league of this organization), is '
  'activated, gets the registration''s birthdate when none is on file and is registered in the league (kept if '
  'there). Returns the player id. P0001 HINTs: registration_not_found, registration_changed (updated_at is not '
  'p_expected_updated_at), registration_not_pending, player_not_found, registration_match_guest, '
  'player_in_other_organization (registered in, or on a team of, another organization''s league), '
  'player_on_team_outside_organization (on a team in none of the organization''s leagues), '
  'player_not_in_organization, player_combined_away (combined into another player for all seasons in a league of '
  'the organization), player_in_progress_game. Service role only.';

revoke all on function public.accept_registration(uuid, uuid, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.accept_registration(uuid, uuid, uuid, timestamptz) to service_role;

-- Imported game results: one row per game, from a game-by-game scores file
-- whose two rows per game (one from each team's side) the import pairs.
-- Read by the public league History page (/l/[slug]/history) with the service
-- role; written only by fn_commit_historical_games inside the one-transaction
-- import commit, and removed by undoing the import.

-- ── 1. Table ─────────────────────────────────────────────────────────────────

create table public.historical_games (
  id                     uuid primary key default gen_random_uuid(),
  batch_id               uuid not null references public.import_batches(id) on delete cascade,
  league_id              uuid not null references public.leagues(id) on delete cascade,
  season_year            smallint not null,
  season_label           text,
  external_game_id       text,
  game_date              date,
  game_time              time,
  location               text,
  round                  text,
  is_playoff             boolean not null,
  home_team_id           uuid references public.teams(id) on delete set null,
  home_opponent_team_id  uuid references public.opponent_teams(id) on delete set null,
  away_team_id           uuid references public.teams(id) on delete set null,
  away_opponent_team_id  uuid references public.opponent_teams(id) on delete set null,
  home_source_label      text not null,
  away_source_label      text not null,
  home_runs              smallint,
  away_runs              smallint,
  home_hits              smallint,
  away_hits              smallint,
  home_errors            smallint,
  away_errors            smallint,
  outcome                text not null,
  is_forfeit             boolean not null default false,
  imported_at            timestamptz not null default now(),

  constraint chk_hg_home_team
    check ( (home_team_id is not null and home_opponent_team_id is null)
         or (home_team_id is null and home_opponent_team_id is not null) ),
  constraint chk_hg_away_team
    check ( (away_team_id is not null and away_opponent_team_id is null)
         or (away_team_id is null and away_opponent_team_id is not null) ),
  constraint chk_hg_different_teams
    check ( coalesce(home_team_id, home_opponent_team_id)
              <> coalesce(away_team_id, away_opponent_team_id) ),
  constraint chk_hg_outcome
    check ( outcome in ('home', 'away', 'tie') ),
  constraint chk_hg_forfeit_not_tie
    check ( not (is_forfeit and outcome = 'tie') ),
  constraint chk_hg_forfeit_no_runs
    check ( not is_forfeit or (home_runs is null and away_runs is null) )
);

comment on table public.historical_games is
  'Imported game results, one row per game (a scores file''s two rows paired). Written only by fn_commit_historical_games.';
comment on column public.historical_games.game_time is
  'Local wall-clock start time as the source file had it; no time zone.';
comment on column public.historical_games.round is
  'The round as the file named it (Regular Season, Playoffs, …).';
comment on column public.historical_games.external_game_id is
  '<file name>#<game id>, unique within a batch.';

create unique index uq_hg_external_game
  on public.historical_games (batch_id, external_game_id)
  where external_game_id is not null;
create index idx_hg_league_season on public.historical_games (league_id, season_year);
create index idx_hg_batch on public.historical_games (batch_id);

alter table public.historical_games enable row level security;

-- Read like the other historical tables; no write policy: writes go only
-- through the security-definer functions below.
create policy "hg_select"
  on public.historical_games for select
  using (
    public.is_league_member(league_id, auth.uid())
    or public.is_league_staff(league_id, auth.uid())
    or public.is_platform_admin()
  );

-- ── 2. Commit ────────────────────────────────────────────────────────────────
-- A duplicate game id is a bug in the caller and fails the whole commit (no
-- `on conflict do nothing`).
create or replace function public.fn_commit_historical_games(
  p_batch_id uuid,
  p_actor    uuid,
  p_rows     jsonb
) returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_league_id      uuid;
  v_elem           jsonb;
  v_home_team      uuid;
  v_home_opponent  uuid;
  v_away_team      uuid;
  v_away_opponent  uuid;
  v_inserted       int := 0;
begin
  select league_id into v_league_id from public.import_batches where id = p_batch_id;
  if v_league_id is null then
    raise exception 'BATCH_NOT_FOUND' using errcode = 'P0002';
  end if;
  if not public.can_manage_league_import(v_league_id, p_actor) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  perform public.historical_import_check_league_ready(v_league_id);

  delete from public.historical_games where batch_id = p_batch_id;

  for v_elem in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb))
  loop
    v_home_team     := nullif(v_elem->>'homeTeamId', '')::uuid;
    v_home_opponent := nullif(v_elem->>'homeOpponentTeamId', '')::uuid;
    v_away_team     := nullif(v_elem->>'awayTeamId', '')::uuid;
    v_away_opponent := nullif(v_elem->>'awayOpponentTeamId', '')::uuid;

    perform public.historical_import_check_team(v_league_id, v_home_team, v_home_opponent);
    perform public.historical_import_check_team(v_league_id, v_away_team, v_away_opponent);

    insert into public.historical_games (
      batch_id, league_id, season_year, season_label, external_game_id,
      game_date, game_time, location, round, is_playoff, is_forfeit, outcome,
      home_team_id, home_opponent_team_id, home_source_label,
      home_runs, home_hits, home_errors,
      away_team_id, away_opponent_team_id, away_source_label,
      away_runs, away_hits, away_errors
    ) values (
      p_batch_id, v_league_id,
      (v_elem->>'seasonYear')::smallint,
      nullif(v_elem->>'seasonLabel', ''),
      nullif(v_elem->>'externalGameId', ''),
      nullif(v_elem->>'gameDate', '')::date,
      nullif(v_elem->>'gameTime', '')::time,
      nullif(v_elem->>'location', ''),
      nullif(v_elem->>'round', ''),
      coalesce((v_elem->>'isPlayoff')::boolean, false),
      coalesce((v_elem->>'isForfeit')::boolean, false),
      v_elem->>'outcome',
      v_home_team, v_home_opponent, v_elem->>'homeSourceLabel',
      (v_elem->>'homeRuns')::smallint, (v_elem->>'homeHits')::smallint, (v_elem->>'homeErrors')::smallint,
      v_away_team, v_away_opponent, v_elem->>'awaySourceLabel',
      (v_elem->>'awayRuns')::smallint, (v_elem->>'awayHits')::smallint, (v_elem->>'awayErrors')::smallint
    );
    v_inserted := v_inserted + 1;
  end loop;

  return jsonb_build_object('inserted', v_inserted);
end;
$$;

revoke execute on function public.fn_commit_historical_games(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.fn_commit_historical_games(uuid, uuid, jsonb) to service_role;

-- ── 3. One-transaction commit gains the game rows ────────────────────────────
-- p_game_rows is last and defaults to none, so a web deploy that doesn't send
-- games keeps working once this migration is applied.
drop function public.fn_commit_historical_import(uuid, uuid, jsonb, jsonb, jsonb);

create function public.fn_commit_historical_import(
  p_batch_id    uuid,
  p_actor       uuid,
  p_player_rows jsonb,
  p_team_rows   jsonb,
  p_details     jsonb,
  p_game_rows   jsonb default '[]'::jsonb
) returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_league_id uuid;
  v_status    public.import_status;
  v_players   jsonb := '{"inserted": 0, "linked": 0}'::jsonb;
  v_teams     jsonb := '{"inserted": 0}'::jsonb;
  v_games     jsonb := '{"inserted": 0}'::jsonb;
begin
  select league_id, status into v_league_id, v_status
    from public.import_batches
    where id = p_batch_id
    for update;
  if v_league_id is null then
    raise exception 'BATCH_NOT_FOUND' using errcode = 'P0002';
  end if;
  if not public.can_manage_league_import(v_league_id, p_actor) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  perform public.historical_import_check_league_ready(v_league_id);
  if v_status not in ('previewed', 'failed') then
    raise exception 'BATCH_NOT_COMMITTABLE:%', v_status using errcode = '55000';
  end if;

  v_players := public.fn_commit_historical_player_stats(p_batch_id, p_actor, coalesce(p_player_rows, '[]'::jsonb));
  if jsonb_array_length(coalesce(p_team_rows, '[]'::jsonb)) > 0 then
    v_teams := public.fn_commit_historical_team_stats(p_batch_id, p_actor, p_team_rows);
  else
    delete from public.historical_team_game_stats where batch_id = p_batch_id;
  end if;
  if jsonb_array_length(coalesce(p_game_rows, '[]'::jsonb)) > 0 then
    v_games := public.fn_commit_historical_games(p_batch_id, p_actor, p_game_rows);
  else
    delete from public.historical_games where batch_id = p_batch_id;
  end if;

  update public.import_batches
    set status = 'completed',
        confirmed_categories = coalesce(
          array(select jsonb_array_elements_text(coalesce(p_details->'categories', '[]'::jsonb)))::public.import_category[],
          '{}'
        ),
        mapping = coalesce(p_details->'mapping', '{}'::jsonb),
        counts = coalesce(p_details->'counts', '{}'::jsonb)
          || jsonb_build_object('player_lines', v_players->'inserted', 'team_lines', v_teams->'inserted',
                                'players_created', v_players->'created', 'games', v_games->'inserted'),
        error_log = '[]'::jsonb,
        committed_at = now()
    where id = p_batch_id;

  return jsonb_build_object(
    'playerLines', v_players->'inserted',
    'linkedLines', v_players->'linked',
    'teamLines', v_teams->'inserted',
    'playersCreated', v_players->'created',
    'games', v_games->'inserted'
  );
end;
$$;

revoke execute on function public.fn_commit_historical_import(uuid, uuid, jsonb, jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.fn_commit_historical_import(uuid, uuid, jsonb, jsonb, jsonb, jsonb) to service_role;

-- ── 4. Undo removes the batch's games ────────────────────────────────────────
create or replace function public.fn_rollback_import_batch(
  p_batch_id uuid,
  p_actor    uuid
) returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_league_id uuid;
begin
  select league_id into v_league_id from public.import_batches where id = p_batch_id;
  if v_league_id is null then
    raise exception 'BATCH_NOT_FOUND' using errcode = 'P0002';
  end if;
  if not public.can_manage_league_import(v_league_id, p_actor) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  delete from public.historical_player_game_stats where batch_id = p_batch_id;
  delete from public.historical_team_game_stats where batch_id = p_batch_id;
  delete from public.historical_games where batch_id = p_batch_id;

  update public.import_batches
    set status = 'rolled_back'
    where id = p_batch_id;
end;
$$;

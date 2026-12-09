-- League awards: keep winners whose player or team is gone through later
-- updates that don't name a new one.
--
-- A deleted winning player or team leaves its winner with a null id and the
-- saved name (on delete set null). The winner guard let that update through,
-- but held every later update to the save-time shape, so deleting the account
-- that entered the winner (created_by on delete set null) failed: a player
-- award's winner no longer has its player. An update now has to pass the
-- shape check only when it names a new player or team (or moves the winner to
-- another award); an update that keeps or clears them goes through.
--
-- Apply before deploying the web code from the same pull request.

create or replace function public.guard_league_award_winner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_award public.league_awards%rowtype;
begin
  -- FOR SHARE: a concurrent change of the award's recipient waits for this winner (and its
  -- lock check then sees it), or this insert waits for the change and reads the new recipient.
  select * into v_award from public.league_awards where id = new.award_id for share;
  if not found then
    return new; -- the foreign key reports it
  end if;

  if new.league_id is distinct from v_award.league_id then
    raise exception 'A winner must be in its award''s league.'
      using errcode = 'P0001', hint = 'award_winner_league_mismatch';
  end if;

  new.award_is_champion := v_award.is_champion;
  new.award_recipient := v_award.recipient;

  -- An update that names no new player or team keeps the winner as it was saved: a
  -- deleted player or team (on delete set null) or a deleted entering account must
  -- not be held to the save-time shape.
  if tg_op = 'UPDATE'
     and new.award_id = old.award_id
     and (new.player_id is null or new.player_id is not distinct from old.player_id)
     and (new.team_id is null or new.team_id is not distinct from old.team_id)
     and (new.opponent_team_id is null or new.opponent_team_id is not distinct from old.opponent_team_id) then
    return new;
  end if;

  if num_nonnulls(new.team_id, new.opponent_team_id) <> 1
     or (v_award.recipient = 'player' and new.player_id is null)
     or (v_award.recipient = 'team' and new.player_id is not null) then
    raise exception 'A player award needs a player, and a team award no player, and every winner one team.'
      using errcode = 'P0001', hint = 'award_winner_shape';
  end if;
  return new;
end;
$$;

comment on function public.guard_league_award_winner() is
  'Trigger function: a winner is in its award''s league, names a player exactly for a player award, and one team; '
  'copies award_is_champion and award_recipient from the award. An update that names no new player or team '
  'skips the shape check, so a winner whose player or team was deleted keeps working.';

revoke all on function public.guard_league_award_winner() from public, anon, authenticated;

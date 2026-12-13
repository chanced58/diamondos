-- ============================================================================
-- Drop practice rep logging
-- ============================================================================
-- The "Log a rep" tool (BP rep logging, the hot/cold hitters it ranked, and
-- the reps the AI practice summary and drill recommendations read) was
-- removed from the web and mobile apps. Nothing reads or writes
-- practice_reps any more, and production never held a row.
--
-- Apply only AFTER the web code that stopped reading the table is deployed:
-- web code from before then queries it on every coach's practice page.
--
-- Refuses to run if the table holds any rows, so no logged rep is ever lost
-- by accident.
-- ============================================================================

-- Held until the drop, so no insert can land between the check and the drop.
lock table public.practice_reps in access exclusive mode;

do $$
begin
  if exists (select 1 from public.practice_reps) then
    raise exception 'practice_reps is not empty; refusing to drop it'
      using hint = 'practice_reps_not_empty';
  end if;
end;
$$;

-- Its policies, indexes and foreign keys go with it.
drop table public.practice_reps;

drop type public.practice_rep_outcome_category;
drop type public.practice_rep_coach_tag;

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

-- One statement, so the lock, the check and the drops share one transaction
-- (the Supabase CLI runs a migration's statements separately) and no insert
-- can land between the check and the drop. The policies, indexes and foreign
-- keys go with the table.
do $$
begin
  lock table public.practice_reps in access exclusive mode;

  if exists (select 1 from public.practice_reps) then
    raise exception 'practice_reps is not empty; refusing to drop it'
      using hint = 'practice_reps_not_empty';
  end if;

  drop table public.practice_reps;
  drop type public.practice_rep_outcome_category;
  drop type public.practice_rep_coach_tag;
end;
$$;

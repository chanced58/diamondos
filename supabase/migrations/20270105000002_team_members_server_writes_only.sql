-- Any signed-in user could join any team they knew the id of, as head coach.
--
-- Production carried an INSERT policy, users_insert_own_membership (WITH CHECK
-- user_id = auth.uid()), that no migration created, the same kind 20261231225000
-- removed from channel_members. It checks neither the team nor the role, accounts
-- are open to anyone through player signup, and team ids are in public league
-- page addresses. A head coach reads and changes everything the team has.
--
-- Every membership is written by the service role or a SECURITY DEFINER function
-- (create_tournament), so signed-in users keep only SELECT. Holding this in the
-- grants, not only in the policies, also keeps a policy added by hand from
-- opening it again.

DROP POLICY IF EXISTS "users_insert_own_membership" ON public.team_members;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.team_members FROM anon, authenticated;

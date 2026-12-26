-- Signed-in users could add themselves to any channel they knew the id of.
--
-- Production carried an INSERT policy, users_insert_own_channel_membership
-- (WITH CHECK user_id = auth.uid()), that no migration created. It let a user
-- insert their own row for any channel with can_post = true, and so read its
-- messages, direct messages included. users_update_own_channel_membership
-- checks only user_id too, so a member could grant themselves can_post, or
-- point their row at another channel by changing channel_id.
--
-- Memberships are written by the service role and SECURITY DEFINER functions.
-- A signed-in user only ever marks a channel read, so that is the one column
-- they keep. Holding this in the grants, not only in the policies, also keeps
-- a policy added by hand from opening it again.

DROP POLICY IF EXISTS "users_insert_own_channel_membership" ON public.channel_members;

REVOKE INSERT, UPDATE ON public.channel_members FROM anon, authenticated;
GRANT UPDATE (last_read_at) ON public.channel_members TO authenticated;

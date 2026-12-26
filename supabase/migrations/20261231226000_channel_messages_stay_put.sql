-- A sent message could be moved to another channel, and a league channel
-- membership was held in its channel only by accident.
--
-- messages and league_messages: the UPDATE policies checked only sender_id, so
-- someone who may only read an announcement channel could post in a channel
-- where they can, then change channel_id and have the message appear as an
-- announcement. is_pinned and created_at were open the same way. No client
-- updates a message: deleting one goes through the service role, and the
-- phone's upsert is ON CONFLICT DO NOTHING, which needs INSERT only. So
-- signed-in users keep no UPDATE at all, and the policies go with it. An edit
-- feature would add a policy and GRANT UPDATE (body, edited_at).
--
-- league_channel_members: the UPDATE policy checks only user_id, and the
-- can_post trigger doesn't look at league_channel_id. An update with a WHERE
-- clause was refused because the SELECT policy also checks the new row; one
-- without a WHERE clause was not. A member only ever marks a channel read, so
-- that is the one column they keep, as on channel_members (20261231225000).
-- Memberships are written by SECURITY DEFINER functions and the service role.

DROP POLICY IF EXISTS "users_update_own_messages" ON public.messages;
DROP POLICY IF EXISTS "league_message_sender_update" ON public.league_messages;
REVOKE UPDATE ON public.messages, public.league_messages FROM anon, authenticated;

REVOKE INSERT, UPDATE ON public.league_channel_members FROM anon, authenticated;
GRANT UPDATE (last_read_at) ON public.league_channel_members TO authenticated;

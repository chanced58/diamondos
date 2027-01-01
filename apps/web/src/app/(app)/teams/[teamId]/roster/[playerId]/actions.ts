'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/stateless-client';
import { createServerClient } from '@/lib/supabase/server';
import { deactivateRosterPlayer, sendRosterPlayerInvite, updateRosterPlayer } from '@/lib/services/roster/roster-players';
import { playerFieldsFromForm } from '../player-form-fields';
import { INVITE_NOT_SENT_PARAM } from './invite-notice';

function serviceClient() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
}

export async function updatePlayerAction(_prevState: string | null | undefined, formData: FormData) {
  const authClient = createServerClient();
  const { data: { user } } = await authClient.auth.getUser();
  if (!user) return 'Not authenticated — please log in again.';

  const teamId = formData.get('teamId') as string;
  const playerId = formData.get('playerId') as string;
  if (!teamId || !playerId) return 'Missing required IDs.';

  const result = await updateRosterPlayer(serviceClient(), user.id, { teamId, playerId, ...playerFieldsFromForm(formData) });
  if (!result.ok) return result.error;

  // The edit saved but its invitation didn't go out: back to the player, whose
  // page says so and offers Send invitation (saving the same email again sends nothing).
  if (result.data.invited === false) redirect(`/teams/${teamId}/roster/${playerId}?${INVITE_NOT_SENT_PARAM}=1`);
  redirect(`/teams/${teamId}/roster`);
}

/**
 * Sends a player with no account the invitation at their roster email again,
 * replacing any still waiting. Returns 'invited' or 'added' (an existing
 * account was connected) on success, else the reason.
 */
export async function sendPlayerInviteAction(_prevState: string | null | undefined, formData: FormData): Promise<string | null> {
  const authClient = createServerClient();
  const { data: { user } } = await authClient.auth.getUser();
  if (!user) return 'Not authenticated — please log in again.';

  const teamId = formData.get('teamId') as string;
  const playerId = formData.get('playerId') as string;
  if (!teamId || !playerId) return 'Missing required IDs.';

  const result = await sendRosterPlayerInvite(serviceClient(), user.id, {
    teamId, playerId, ...(formData.get('playerAgeConfirmed') === 'yes' && { playerAgeConfirmed: true }),
  });
  if (!result.ok) return result.error;

  revalidatePath(`/teams/${teamId}/roster/${playerId}`);
  return result.data.outcome;
}

export async function deactivatePlayerAction(_prevState: string | null | undefined, formData: FormData) {
  const authClient = createServerClient();
  const { data: { user } } = await authClient.auth.getUser();
  if (!user) return 'Not authenticated — please log in again.';

  const teamId = formData.get('teamId') as string;
  const playerId = formData.get('playerId') as string;
  if (!teamId || !playerId) return 'Missing required IDs.';

  const result = await deactivateRosterPlayer(serviceClient(), user.id, { teamId, playerId, reason: 'deactivated' });
  if (!result.ok) return result.error;

  redirect(`/teams/${teamId}/roster`);
}

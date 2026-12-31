'use server';

import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/stateless-client';
import { createServerClient } from '@/lib/supabase/server';
import {
  commitGameChangerImport,
  listImportableGames,
  previewGameChangerImport,
  type GameChangerImportPreview,
  type ImportableGame,
} from '@/lib/services/games/gamechanger-import';
import { serviceError, type ServiceResult } from '@/lib/services/result';
import { revalidateImportedGame } from '@/lib/games/revalidate-imported-game';

/** Thin wrappers over the GameChanger import services; the services validate and authorize. */

const NOT_SIGNED_IN = 'Not authenticated — please log in again.';

async function signedInUserId(): Promise<string | null> {
  const { data: { user } } = await createServerClient().auth.getUser();
  return user?.id ?? null;
}

function serviceClient(): SupabaseClient {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    global: { fetch: (input, init) => fetch(input, { ...init, cache: 'no-store' }) },
  });
}

export async function listImportableGamesAction(teamId: unknown): Promise<ServiceResult<ImportableGame[]>> {
  const userId = await signedInUserId();
  if (!userId) return serviceError('forbidden', NOT_SIGNED_IN);
  return listImportableGames(serviceClient(), userId, { teamId });
}

export async function previewGameChangerImportAction(
  input: unknown,
): Promise<ServiceResult<GameChangerImportPreview>> {
  const userId = await signedInUserId();
  if (!userId) return serviceError('forbidden', NOT_SIGNED_IN);
  return previewGameChangerImport(serviceClient(), userId, input);
}

export async function commitGameChangerImportAction(input: unknown): Promise<ServiceResult<{ gameId: string }>> {
  const userId = await signedInUserId();
  if (!userId) return serviceError('forbidden', NOT_SIGNED_IN);
  const result = await commitGameChangerImport(serviceClient(), userId, input, 'web');
  if (result.ok) revalidateImportedGame(result.data.gameId);
  return result;
}

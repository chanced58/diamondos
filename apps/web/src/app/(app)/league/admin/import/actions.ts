'use server';

import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/stateless-client';
import type {
  CommitImportInput,
  PreviewImportInput,
  PreviewImportPlayersInput,
  RollbackImportInput,
} from '@baseball/shared';
import { createServerClient } from '@/lib/supabase/server';
import { serviceError, type ServiceResult } from '@/lib/services/result';
import {
  analyzeHistoricalImport,
  commitHistoricalImport,
  previewHistoricalImport,
  previewImportPlayers,
  rollbackHistoricalImport,
  type AnalyzeResult,
  type CommitResult,
  type ImportPlayerPreview,
  type LeaguePlayerOption,
  type PreviewResult,
} from '@/lib/services/historical-import/historical-import';

/**
 * Server actions for the historical import portal. The league admin page
 * (/league/admin/import) and the platform admin page (/admin/imports) both use
 * them; each is a thin wrapper over lib/services/historical-import, which
 * authorizes the actor (platform admin, or league admin of the league).
 */

function serviceDb() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
}

async function currentUserId(): Promise<string | null> {
  const {
    data: { user },
  } = await createServerClient().auth.getUser();
  return user?.id ?? null;
}

function revalidatePortal(): void {
  revalidatePath('/league/admin/import');
  revalidatePath('/admin/imports');
}

const SIGNED_OUT = 'Sign in again to continue.';

export async function analyzeImportAction(formData: FormData): Promise<ServiceResult<AnalyzeResult>> {
  const userId = await currentUserId();
  if (!userId) return serviceError('forbidden', SIGNED_OUT);

  const uploads = formData.getAll('files').filter((f): f is File => f instanceof File);
  const files = await Promise.all(
    uploads.map(async (file) => ({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) })),
  );
  const result = await analyzeHistoricalImport(serviceDb(), userId, {
    leagueId: formData.get('leagueId'),
    sourcePlatform: formData.get('sourcePlatform'),
    files,
  });
  // A failure after the batch row was created still changes the history list.
  revalidatePortal();
  return result;
}

export async function previewImportAction(input: PreviewImportInput): Promise<ServiceResult<PreviewResult>> {
  const userId = await currentUserId();
  if (!userId) return serviceError('forbidden', SIGNED_OUT);
  return previewHistoricalImport(serviceDb(), userId, input);
}

export async function previewImportPlayersAction(
  input: PreviewImportPlayersInput,
): Promise<ServiceResult<{ players: ImportPlayerPreview[]; leaguePlayers: LeaguePlayerOption[] }>> {
  const userId = await currentUserId();
  if (!userId) return serviceError('forbidden', SIGNED_OUT);
  return previewImportPlayers(serviceDb(), userId, input);
}

export async function commitImportAction(input: CommitImportInput): Promise<ServiceResult<CommitResult>> {
  const userId = await currentUserId();
  if (!userId) return serviceError('forbidden', SIGNED_OUT);
  const result = await commitHistoricalImport(serviceDb(), userId, input);
  revalidatePortal();
  return result;
}

export async function rollbackImportAction(input: RollbackImportInput): Promise<ServiceResult<null>> {
  const userId = await currentUserId();
  if (!userId) return serviceError('forbidden', SIGNED_OUT);
  const result = await rollbackHistoricalImport(serviceDb(), userId, input);
  if (result.ok) revalidatePortal();
  return result;
}

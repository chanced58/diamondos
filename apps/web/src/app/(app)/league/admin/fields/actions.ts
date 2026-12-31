'use server';

import { revalidatePath } from 'next/cache';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/stateless-client';
import { createServerClient } from '@/lib/supabase/server';
import {
  createPlayingField,
  deactivatePlayingField,
  updatePlayingField,
} from '@/lib/services/playing-fields/playing-fields';
import type { ServiceResult } from '@/lib/services/result';

// Thin wrappers over lib/services/playing-fields, shared with the organization
// page's Fields card; each returns an error message or null.

const PAGE = '/league/admin/fields';
const ORGANIZATION_PAGE = '/(app)/organization/[orgSlug]';

async function run<T>(
  action: (db: SupabaseClient, userId: string) => Promise<ServiceResult<T>>,
  paths: string[],
): Promise<string | null> {
  const auth = createServerClient();
  const { data: { user } } = await auth.auth.getUser();
  if (!user) return 'Not authenticated — please log in again.';

  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const result = await action(db, user.id);
  if (!result.ok) return result.error;

  for (const path of paths) revalidatePath(path);
  // An organization's fields are shared: its page lists them too. Every organization page
  // (the route pattern), as the league's organization slug is not at hand here.
  revalidatePath(ORGANIZATION_PAGE, 'page');
  return null;
}

export async function createPlayingFieldAction(input: unknown): Promise<string | null> {
  return run((db, userId) => createPlayingField(db, userId, input), [PAGE]);
}

export async function updatePlayingFieldAction(input: unknown): Promise<string | null> {
  return run((db, userId) => updatePlayingField(db, userId, input), [PAGE]);
}

export async function deactivatePlayingFieldAction(input: unknown): Promise<string | null> {
  return run((db, userId) => deactivatePlayingField(db, userId, input), [PAGE]);
}

import type { SupabaseClient } from '@supabase/supabase-js';
import { TERMS_VERSION } from '@baseball/shared/src/terms';

export async function hasAcceptedTerms(db: SupabaseClient, userId: string, version: string = TERMS_VERSION): Promise<boolean> {
  const { data, error } = await db.from('terms_acceptances')
    .select('version').eq('user_id', userId).eq('version', version).maybeSingle();
  if (error) throw error;
  return data?.version === version;
}

/** Call with the user's own session. RLS checks the account and edition. */
export async function recordTermsAcceptance(db: SupabaseClient, userId: string, platform: 'web' | 'mobile') {
  const { error } = await db.from('terms_acceptances').insert({ user_id: userId, version: TERMS_VERSION, platform });
  // The other client may have saved the same edition while this page was open.
  if (error && !(error.code === '23505' && await hasAcceptedTerms(db, userId))) throw error;
}

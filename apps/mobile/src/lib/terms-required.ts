import { TERMS_VERSION } from '@baseball/shared/src/terms';
import { getSupabaseClient } from './supabase';

type Listener = (userId: string, version: string) => void;
const listeners = new Set<Listener>();

export function onTermsRequired(listener: Listener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

// A delayed 403 from a previous sign-in must never interrupt the new account.
// Notify only about the account and edition, never forward credentials or URLs.
export async function notifyTermsRequired(requestToken: string, version: unknown) {
  const { data: { session } } = await getSupabaseClient().auth.getSession();
  if (!session || session.access_token !== requestToken) return;
  const required = typeof version === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(version)
    ? version : TERMS_VERSION;
  for (const listener of listeners) listener(session.user.id, required);
}

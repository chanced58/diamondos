import { createClient as createSupabaseClient } from '@supabase/supabase-js';

/**
 * supabase-js `createClient` for server code, with the same arguments and types.
 *
 * Outside a browser the library's defaults start a 30-second token refresh timer
 * that is never cleared, so each client, and the request that made it, stays in
 * memory until the web server runs out and restarts. A client made for one
 * request has no session to refresh or save, so both are always off here.
 *
 * Every server file must create its clients with this, not with supabase-js
 * directly (a test checks). The cookie-session client in `./server` is separate
 * and already starts no timer.
 */
export const createClient = ((supabaseUrl, supabaseKey, options) =>
  createSupabaseClient(supabaseUrl, supabaseKey, {
    ...options,
    auth: { ...options?.auth, autoRefreshToken: false, persistSession: false },
  })) as typeof createSupabaseClient;

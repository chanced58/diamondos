import React, { createContext, useContext, useEffect, useState } from 'react';
import { AppState } from 'react-native';
import type { Session, User } from '@supabase/supabase-js';
import { getSupabaseClient } from '../lib/supabase';
import { unregisterPushToken } from '../lib/notifications';
import { clearCachedMe } from '../features/teams/me';

interface AuthContextValue {
  session: Session | null;
  user: User | null;
  loading: boolean;
  signOut: (scope?: 'local') => Promise<void>;
}

const SIGN_OUT_CLEANUP_TIMEOUT_MS = 5_000;

const AuthContext = createContext<AuthContextValue>({
  session: null,
  user: null,
  loading: true,
  signOut: async () => {},
});

export function useAuth() {
  return useContext(AuthContext);
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const supabase = getSupabaseClient();

    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session);
      setLoading(false);
      // The client starts its refresh timer as it finishes initializing, which
      // can be after the app left the foreground (or it started outside it).
      if (AppState.currentState !== 'active') void supabase.auth.stopAutoRefresh();
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setSession(session);
    });

    return () => subscription.unsubscribe();
  }, []);

  // The client starts its own token refresh timer; keep it to the foreground.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      const { auth } = getSupabaseClient();
      void (state === 'active' ? auth.startAutoRefresh() : auth.stopAutoRefresh());
    });
    return () => subscription.remove();
  }, []);

  // Device cleanup runs first, while the session can still authorize the
  // push-token delete. It is capped so a slow network can't hold the button:
  // a token left undeleted stays stored and the next sign-out retries it.
  const signOut = async (scope?: 'local') => {
    await Promise.race([
      Promise.all([unregisterPushToken(), clearCachedMe()]),
      new Promise((resolve) => setTimeout(resolve, SIGN_OUT_CLEANUP_TIMEOUT_MS)),
    ]);
    const supabase = getSupabaseClient();
    const { error } = await supabase.auth.signOut(scope ? { scope } : undefined);
    if (error && scope === 'local') throw error;
    if (error) console.warn('Sign out failed', error);
  };

  return (
    <AuthContext.Provider value={{ session, user: session?.user ?? null, loading, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}

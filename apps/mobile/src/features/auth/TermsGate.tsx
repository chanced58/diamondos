import { useEffect, useState, type ReactNode } from 'react';
import { ActivityIndicator, AppState, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as SecureStore from 'expo-secure-store';
import * as SplashScreen from 'expo-splash-screen';
import { hasAcceptedTerms, recordTermsAcceptance } from '@baseball/database/src/terms';
import { TERMS_CONFIRMATION, TERMS_SECTIONS, TERMS_VERSION } from '@baseball/shared/src/terms';
import { useAuth } from '../../providers/AuthProvider';
import { getSupabaseClient } from '../../lib/supabase';
import { onTermsRequired } from '../../lib/terms-required';
import { PrivacyPolicyLink, TermsLink } from '../about/PrivacyPolicyLink';

type State = 'checking' | 'failed' | 'review' | 'saving' | 'accepted';

// Mount account services (including sync and push registration) only after
// acceptance. Key the whole decision to the user so state cannot cross accounts.
export function TermsGate({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) return null;
  if (!user) return <>{children}</>;
  return (
    <AccountTerms key={user.id} userId={user.id} email={user.email}>
      {children}
    </AccountTerms>
  );
}

function AccountTerms({ userId, email, children }: { userId: string; email?: string; children: ReactNode }) {
  const { signOut } = useAuth();
  const [state, setState] = useState<State>('checking');
  const [attempt, setAttempt] = useState<{ reason: 'initial' | 'retry' | 'manual' | 'challenge' }>({ reason: 'initial' });
  const [version, setVersion] = useState<string>(TERMS_VERSION);
  const [agreed, setAgreed] = useState(false);
  const [error, setError] = useState('');
  const key = `inninglink.terms.${userId}`;

  useEffect(() => {
    if (state !== 'accepted') return;
    return onTermsRequired((account, required) => {
      if (account !== userId) return;
      setVersion(required);
      setAgreed(false);
      setError('');
      setState('checking');
      setAttempt({ reason: 'challenge' });
    });
  }, [state, userId]);

  useEffect(() => {
    let current = true;
    async function check() {
      // Only a positive, server-confirmed receipt can unlock offline scoring.
      if (attempt.reason === 'initial') {
        const cached = await SecureStore.getItemAsync(key).catch((reason) => {
          console.warn('Could not read cached terms version', reason);
          return null;
        });
        if (!current) return;
        // Keep a newer server requirement across restarts, even when this
        // build can only display the newer edition in the browser.
        const edition = cached?.replace(/^pending:/, '');
        if (edition && /^\d{4}-\d{2}-\d{2}$/.test(edition) && edition > version) {
          setVersion(edition);
          return;
        }
        if (cached === version) {
          setState('accepted');
          return;
        }
      } else if (attempt.reason === 'challenge') {
        await SecureStore.setItemAsync(key, `pending:${version}`).catch((reason) => {
          console.warn('Could not record the pending terms version', reason);
        });
      }
      void SplashScreen.hideAsync();
      const accepted = await hasAcceptedTerms(getSupabaseClient(), userId, version);
      if (!current) return;
      if (accepted) cacheReceipt(key, version);
      else if (attempt.reason === 'manual') setError('We haven’t found acceptance for this account. Check that you used the same sign-in email.');
      setState(accepted ? 'accepted' : 'review');
    }
    check().catch((reason) => {
      console.warn('Could not verify terms acceptance', reason);
      if (current) setState('failed');
    });
    return () => { current = false; };
  }, [attempt, key, userId, version]);

  // Check quietly after a browser visit. Never discard the reader's scroll
  // position or checkbox, or let an old read race a save or account change.
  useEffect(() => {
    if (state !== 'review' && state !== 'failed') return;
    let current = true;
    const subscription = AppState.addEventListener('change', (next) => {
      if (next !== 'active') return;
      void hasAcceptedTerms(getSupabaseClient(), userId, version).then((accepted) => {
        if (!current) return;
        if (accepted) cacheReceipt(key, version);
        setState(accepted ? 'accepted' : 'review');
      }).catch((reason) => console.warn('Could not refresh terms on return', reason));
    });
    return () => { current = false; subscription.remove(); };
  }, [key, state, userId, version]);

  async function accept() {
    if (!agreed || state !== 'review' || version !== TERMS_VERSION) return;
    setState('saving');
    setError('');
    try {
      await recordTermsAcceptance(getSupabaseClient(), userId, 'mobile');
      cacheReceipt(key, version);
      setState('accepted');
    } catch (reason) {
      console.warn('Could not save terms acceptance', reason);
      setError('We couldn’t save your decision. Check your connection and try again.');
      setState('review');
    }
  }

  async function decline() {
    try {
      await signOut('local');
    } catch (reason) {
      console.warn('Could not sign out', reason);
      setError('We couldn’t sign you out. Please try again.');
    }
  }

  if (state === 'accepted') return <>{children}</>;
  if (state === 'checking') {
    return <View className="flex-1 justify-center bg-white"><ActivityIndicator accessibilityLabel="Checking terms" /></View>;
  }
  const saving = state === 'saving';
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: 'white' }}>
      <ScrollView contentContainerStyle={{ padding: 24, paddingBottom: 44 }}>
        <Text className="font-semibold text-blue-800">InningLink · Version {version}</Text>
        <Text accessibilityRole="header" className="mt-2 text-3xl font-bold text-gray-900">Terms of Use</Text>
        <Text className="mt-3 text-base text-gray-700">
          Please review and accept the terms to continue{email ? ` as ${email}` : ''}. You only need to accept once for the website and mobile app.
        </Text>
        {state === 'review' && (
          <TouchableOpacity accessibilityRole="button" className="py-4" onPress={() => {
            setError('');
            setState('checking');
            setAttempt({ reason: 'manual' });
          }}>
            <Text className="font-semibold text-blue-800">Already accepted? Check again</Text>
          </TouchableOpacity>
        )}
        {state === 'failed' ? (
          <>
            <Text accessibilityRole="alert" className="mt-5 text-base text-red-800">Connect to the internet to verify your acceptance.</Text>
            <TouchableOpacity accessibilityRole="button" className="py-4" onPress={() => {
              setState('checking');
              setAttempt({ reason: 'retry' });
            }}>
              <Text className="font-semibold text-blue-800">Try again</Text>
            </TouchableOpacity>
          </>
        ) : version !== TERMS_VERSION ? (
          <View className="mt-4">
            <Text className="text-base leading-6 text-gray-800">
              A newer version is available. Open the terms below in your browser, sign in with the same account, then return here after you accept.
            </Text>
            <TermsLink />
          </View>
        ) : (
          <>
            {TERMS_SECTIONS.map(({ heading, paragraphs }) => (
              <View key={heading} className="mt-5">
                <Text accessibilityRole="header" className="text-lg font-bold text-gray-900">{heading}</Text>
                {paragraphs.map((text) => <Text key={text} className="mt-2 text-base leading-6 text-gray-800">{text}</Text>)}
              </View>
            ))}
            <PrivacyPolicyLink />
            <TouchableOpacity
              accessibilityRole="checkbox"
              accessibilityLabel={TERMS_CONFIRMATION}
              accessibilityState={{ checked: agreed, disabled: saving }}
              disabled={saving}
              onPress={() => setAgreed(!agreed)}
              className="flex-row items-start gap-3 py-4"
            >
              <View className="h-6 w-6 rounded border-2 border-blue-800 items-center justify-center">
                <Text className="font-bold text-blue-800">{agreed ? '✓' : ''}</Text>
              </View>
              <Text className="flex-1 text-base text-gray-900">{TERMS_CONFIRMATION}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              accessibilityRole="button"
              disabled={!agreed || saving}
              className={agreed && !saving ? 'rounded-xl bg-blue-800 p-4' : 'rounded-xl bg-gray-500 p-4'}
              onPress={accept}
            >
              <Text className="text-center text-base font-semibold text-white">{saving ? 'Saving…' : 'Accept and continue'}</Text>
            </TouchableOpacity>
          </>
        )}
        {error ? <Text accessibilityRole="alert" className="mt-3 text-red-800">{error}</Text> : null}
        <TouchableOpacity accessibilityRole="button" disabled={saving} onPress={decline} className="py-4">
          <Text className="text-center text-base text-blue-800 underline">Decline and sign out</Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

function cacheReceipt(key: string, version: string) {
  void SecureStore.setItemAsync(key, version).catch((error) => console.warn('Could not cache terms version', error));
}

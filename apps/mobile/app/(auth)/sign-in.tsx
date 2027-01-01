import { useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  KeyboardAvoidingView,
  ScrollView,
  Platform,
} from 'react-native';
import { passwordSignInErrorMessage } from '@baseball/shared';
import { PrivacyPolicyLink, TermsLink } from '../../src/features/about/PrivacyPolicyLink';
import { versionLabel } from '../../src/lib/app-version';
import { getSupabaseClient } from '../../src/lib/supabase';
import { AUTH_CALLBACK_URL } from '../../src/features/auth/auth-callback';
import {
  UNREGISTERED_EMAIL_MESSAGE,
  isUnregisteredEmailError,
  requestPasswordReset,
} from '../../src/features/auth/password-reset';

/**
 * Input validation at the boundary, before either Supabase call.
 *
 * The OTP check asserts digits only and deliberately no length: these codes
 * arrive as 8 digits even though the docs describe 6, so a length rule would
 * reject valid codes. Digits-only still catches the common paste mistakes —
 * a whole magic-link URL, or a code with stray whitespace.
 */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const OTP_PATTERN = /^\d+$/;

/**
 * Shared by both branches of this screen so the form stays vertically
 * centred on devices where it fits (the current, screenshotted look) while
 * still allowing the ScrollView to grow and scroll past the viewport when
 * accessibility text sizing or a landscape keyboard pushes it past the fold
 * (finding M5). `flexGrow: 1` is what lets the content container be *at
 * least* the visible height (so centring has room to work) without
 * preventing it from growing taller than that when content overflows.
 */
const CENTERED_SCROLL_CONTENT = {
  flexGrow: 1,
  alignItems: 'center' as const,
  justifyContent: 'center' as const,
  paddingHorizontal: 24,
};

/**
 * password: email + password (the default).
 * link: email only, sends a magic link and code (for anyone without a password).
 * forgot: email only, sends a password reset link that opens the web.
 */
type Mode = 'password' | 'link' | 'forgot';

const SECONDARY_LINK_CLASS = 'py-3';
const SECONDARY_LINK_HIT_SLOP = { top: 8, bottom: 8, left: 8, right: 8 };

export default function SignInScreen() {
  const [mode, setMode] = useState<Mode>('password');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [sent, setSent] = useState(false);
  const [resetSent, setResetSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const supabase = getSupabaseClient();

  function switchMode(next: Mode) {
    setMode(next);
    setError(null);
    setPassword('');
  }

  async function handlePasswordSignIn() {
    const normalizedEmail = email.toLowerCase().trim();
    // The keyboard's Go key calls this too, so block a second press while one is pending.
    if (loading || !normalizedEmail || !password) return;
    if (!EMAIL_PATTERN.test(normalizedEmail)) {
      setError('Enter a valid email address.');
      return;
    }
    setLoading(true);
    setError(null);

    try {
      const { error: signInError } = await supabase.auth.signInWithPassword({
        email: normalizedEmail,
        password,
      });
      // On success, AuthProvider's onAuthStateChange picks up the new session
      // and (auth)/_layout.tsx redirects to (tabs) automatically.
      if (signInError) setError(passwordSignInErrorMessage(signInError));
    } catch (err) {
      console.warn('sign-in: password sign-in threw', err);
      setError('Couldn’t reach InningLink. Check your connection and try again.');
    } finally {
      setLoading(false);
    }
  }

  async function handleForgotPassword() {
    const normalizedEmail = email.toLowerCase().trim();
    if (!normalizedEmail) return;
    if (!EMAIL_PATTERN.test(normalizedEmail)) {
      setError('Enter a valid email address.');
      return;
    }
    setLoading(true);
    setError(null);
    const problem = await requestPasswordReset(normalizedEmail);
    if (problem) setError(problem);
    else setResetSent(true);
    setLoading(false);
  }

  async function handleSignIn() {
    const normalizedEmail = email.toLowerCase().trim();
    if (!normalizedEmail) return;
    if (!EMAIL_PATTERN.test(normalizedEmail)) {
      setError('Enter a valid email address.');
      return;
    }
    setLoading(true);
    setError(null);

    const { error: signInError } = await supabase.auth.signInWithOtp({
      email: normalizedEmail,
      options: {
        // Invite-only, as the web's send-magic-link route: never create an
        // account for an address the platform doesn't know.
        shouldCreateUser: false,
        emailRedirectTo: AUTH_CALLBACK_URL,
      },
    });

    if (signInError) {
      setError(isUnregisteredEmailError(signInError) ? UNREGISTERED_EMAIL_MESSAGE : signInError.message);
    } else {
      setSent(true);
    }
    setLoading(false);
  }

  async function handleVerifyCode() {
    const normalizedEmail = email.toLowerCase().trim();
    const normalizedCode = code.trim();
    if (!normalizedCode) return;
    if (!EMAIL_PATTERN.test(normalizedEmail)) {
      setError('Enter a valid email address.');
      return;
    }
    if (!OTP_PATTERN.test(normalizedCode)) {
      setError('The code is the number from the email — digits only.');
      return;
    }
    setVerifying(true);
    setError(null);

    const { error: verifyError } = await supabase.auth.verifyOtp({
      email: normalizedEmail,
      token: normalizedCode,
      type: 'email',
    });

    if (verifyError) {
      setError(verifyError.message);
    }
    // On success, AuthProvider's onAuthStateChange picks up the new session
    // and (auth)/_layout.tsx redirects to (tabs) automatically.
    setVerifying(false);
  }

  if (resetSent) {
    return (
      <KeyboardAvoidingView
        className="flex-1 bg-brand-900"
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView
          testID="sign-in-scroll-reset-sent"
          className="flex-1"
          contentContainerStyle={CENTERED_SCROLL_CONTENT}
          keyboardShouldPersistTaps="handled"
        >
          <Text className="text-5xl mb-4">📧</Text>
          <Text className="text-white text-2xl font-bold mb-2">Check your email</Text>
          <Text className="text-blue-300 text-center mb-8">
            If {email.trim()} has an account, we sent it a link to choose a new password. Open it,
            set your password, then come back and sign in with it.
          </Text>
          <TouchableOpacity
            testID="back-to-sign-in-button"
            className={SECONDARY_LINK_CLASS}
            hitSlop={SECONDARY_LINK_HIT_SLOP}
            onPress={() => {
              setResetSent(false);
              switchMode('password');
            }}
          >
            <Text className="text-blue-300 underline text-sm">Back to sign in</Text>
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    );
  }

  if (sent) {
    return (
      <KeyboardAvoidingView
        className="flex-1 bg-brand-900"
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView
          testID="sign-in-scroll-sent"
          className="flex-1"
          contentContainerStyle={CENTERED_SCROLL_CONTENT}
          keyboardShouldPersistTaps="handled"
        >
          <Text className="text-5xl mb-4">📧</Text>
          <Text className="text-white text-2xl font-bold mb-2">Check your email</Text>
          <Text className="text-blue-300 text-center mb-8">
            We sent a code to {email}. Tap the link, or enter the code below.
          </Text>

          <View className="w-full mb-4">
            <Text className="text-blue-200 text-sm font-medium mb-1">Verification code</Text>
            <TextInput
              keyboardAppearance="light"
              className="bg-white/10 border border-white/20 rounded-xl px-4 py-3.5 text-white text-base text-center tracking-widest"
              placeholder="Enter code"
              placeholderTextColor="rgba(147,197,253,0.5)"
              value={code}
              onChangeText={setCode}
              keyboardType="number-pad"
              maxLength={16}
            />
          </View>

          {error && (
            <View className="w-full bg-red-500/20 border border-red-400/30 rounded-xl px-4 py-3 mb-4">
              <Text className="text-red-300 text-sm">{error}</Text>
            </View>
          )}

          <TouchableOpacity
            testID="verify-code-button"
            className={`w-full bg-white rounded-xl py-3.5 items-center mb-4 ${
              verifying || !code.trim() ? 'opacity-50' : ''
            }`}
            onPress={handleVerifyCode}
            disabled={verifying || !code.trim()}
          >
            <Text className="text-brand-700 font-bold text-base">
              {verifying ? 'Verifying...' : 'Verify code'}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            testID="use-different-email-button"
            className="py-3"
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            onPress={() => {
              setSent(false);
              setCode('');
              setError(null);
            }}
          >
            <Text className="text-blue-300 underline text-sm">Use a different email</Text>
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    );
  }

  return (
    <KeyboardAvoidingView
      className="flex-1 bg-brand-900"
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <ScrollView
        testID="sign-in-scroll-form"
        className="flex-1"
        contentContainerStyle={CENTERED_SCROLL_CONTENT}
        keyboardShouldPersistTaps="handled"
      >
        <Text className="text-white text-3xl font-bold mb-2">InningLink</Text>
        <Text className="text-blue-300 mb-10">Sign in to your account</Text>

        <View className="w-full mb-4">
          <Text className="text-blue-200 text-sm font-medium mb-1">Email address</Text>
          <TextInput
            keyboardAppearance="light"
            className="bg-white/10 border border-white/20 rounded-xl px-4 py-3.5 text-white text-base"
            placeholder="coach@school.edu"
            placeholderTextColor="rgba(147,197,253,0.5)"
            value={email}
            onChangeText={setEmail}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="email"
            textContentType="username"
          />
        </View>

        {mode === 'password' && (
          <View className="w-full mb-4">
            <Text className="text-blue-200 text-sm font-medium mb-1">Password</Text>
            <TextInput
              testID="password-input"
              keyboardAppearance="light"
              className="bg-white/10 border border-white/20 rounded-xl px-4 py-3.5 text-white text-base"
              placeholder="Password"
              placeholderTextColor="rgba(147,197,253,0.5)"
              value={password}
              onChangeText={setPassword}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="current-password"
              textContentType="password"
              onSubmitEditing={() => void handlePasswordSignIn()}
              returnKeyType="go"
            />
          </View>
        )}

        {error && (
          <View className="w-full bg-red-500/20 border border-red-400/30 rounded-xl px-4 py-3 mb-4">
            <Text className="text-red-300 text-sm">{error}</Text>
          </View>
        )}

        {mode === 'password' && (
          <TouchableOpacity
            testID="sign-in-password-button"
            className={`w-full bg-white rounded-xl py-3.5 items-center ${
              loading || !email.trim() || !password ? 'opacity-50' : ''
            }`}
            onPress={handlePasswordSignIn}
            disabled={loading || !email.trim() || !password}
          >
            <Text className="text-brand-700 font-bold text-base">
              {loading ? 'Signing in...' : 'Sign in'}
            </Text>
          </TouchableOpacity>
        )}

        {mode === 'link' && (
          <TouchableOpacity
            testID="send-magic-link-button"
            className={`w-full bg-white rounded-xl py-3.5 items-center ${
              loading || !email ? 'opacity-50' : ''
            }`}
            onPress={handleSignIn}
            disabled={loading || !email.trim()}
          >
            <Text className="text-brand-700 font-bold text-base">
              {loading ? 'Sending...' : 'Send magic link'}
            </Text>
          </TouchableOpacity>
        )}

        {mode === 'forgot' && (
          <TouchableOpacity
            testID="send-reset-link-button"
            className={`w-full bg-white rounded-xl py-3.5 items-center ${
              loading || !email ? 'opacity-50' : ''
            }`}
            onPress={handleForgotPassword}
            disabled={loading || !email.trim()}
          >
            <Text className="text-brand-700 font-bold text-base">
              {loading ? 'Sending...' : 'Send reset link'}
            </Text>
          </TouchableOpacity>
        )}

        <Text className="text-blue-400 text-xs text-center mt-6">
          {mode === 'password'
            ? 'Use the email your invite was sent to.'
            : mode === 'link'
              ? "No password needed. We'll email you a link and a code."
              : "We'll email you a link to choose a new password."}
        </Text>

        <View className="items-center mt-4">
          {mode === 'password' ? (
            <>
              <TouchableOpacity
                testID="forgot-password-button"
                className={SECONDARY_LINK_CLASS}
                hitSlop={SECONDARY_LINK_HIT_SLOP}
                onPress={() => switchMode('forgot')}
              >
                <Text className="text-blue-300 underline text-sm">Forgot password?</Text>
              </TouchableOpacity>
              <TouchableOpacity
                testID="use-magic-link-button"
                className={SECONDARY_LINK_CLASS}
                hitSlop={SECONDARY_LINK_HIT_SLOP}
                onPress={() => switchMode('link')}
              >
                <Text className="text-blue-300 underline text-sm">Email me a sign-in link instead</Text>
              </TouchableOpacity>
            </>
          ) : (
            <TouchableOpacity
              testID="use-password-button"
              className={SECONDARY_LINK_CLASS}
              hitSlop={SECONDARY_LINK_HIT_SLOP}
              onPress={() => switchMode('password')}
            >
              <Text className="text-blue-300 underline text-sm">Sign in with a password</Text>
            </TouchableOpacity>
          )}
        </View>

        <Text className="text-blue-200 text-xs text-center mt-4">Accounts are for ages 13 and up.</Text>
        <View className="flex-row flex-wrap justify-center">
          <PrivacyPolicyLink onDark />
          <TermsLink onDark />
        </View>
        {/* Someone who can't sign in can't reach More → About. */}
        <Text selectable className="text-blue-400 text-xs text-center mt-2">
          Version {versionLabel()}
        </Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

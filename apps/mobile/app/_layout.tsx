import '../global.css';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { AndroidKeyboardResize } from '../src/navigation/AndroidKeyboardResize';
import { useEffect } from 'react';
import { Stack, type ErrorBoundaryProps } from 'expo-router';
import { DatabaseProvider } from '@nozbe/watermelondb/DatabaseProvider';
import * as SplashScreen from 'expo-splash-screen';
import { AuthProvider, useAuth } from '../src/providers/AuthProvider';
import { TermsGate } from '../src/features/auth/TermsGate';
import { QueryProvider } from '../src/providers/QueryProvider';
import { RoleProvider } from '../src/providers/RoleProvider';
import { SyncProvider } from '../src/providers/SyncProvider';
import { database } from '../src/db';
import { NavigationThemeProvider } from '../src/navigation/NavigationThemeProvider';
import { ThemeProvider, useThemePreference } from '../src/theme/ThemeProvider';
import { ErrorFallback } from '../src/features/errors/ErrorFallback';
import {
  registerForPushNotifications,
  setupNotificationDeepLinks,
} from '../src/lib/notifications';

SplashScreen.preventAutoHideAsync();

// Renders outside every provider (they may be what crashed), so it needs none.
export function ErrorBoundary(props: ErrorBoundaryProps) {
  return <ErrorFallback {...props} variant="app" />;
}

function RootLayoutNav() {
  const { loading, user } = useAuth();
  const { ready: themeReady } = useThemePreference();
  const appReady = !loading && themeReady;

  // Splash stays up until auth and the stored theme are both known, so a
  // saved Dark/Dugout choice never flashes Light on cold start.
  useEffect(() => {
    if (appReady) {
      SplashScreen.hideAsync();
    }
  }, [appReady]);

  // Runs in the same commit that mounts the Stack: a cold-start notification
  // tap can't navigate before the root layout exists.
  useEffect(() => {
    if (appReady) {
      setupNotificationDeepLinks();
    }
  }, [appReady]);

  // Per signed-in user: sign-out removes the device's push token, so a
  // sign-in during the same session has to register it again.
  useEffect(() => {
    if (!loading && user) {
      registerForPushNotifications().catch(console.warn);
    }
  }, [loading, user?.id]);

  if (!appReady) return null;

  return (
    <NavigationThemeProvider>
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="(auth)" />
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="auth-callback" />
      </Stack>
    </NavigationThemeProvider>
  );
}

export default function RootLayout() {
  return (
    <KeyboardProvider>
      <AndroidKeyboardResize>
        <ThemeProvider>
          <DatabaseProvider database={database}>
            <AuthProvider>
              <TermsGate>
                <QueryProvider>
                  <RoleProvider>
                    <SyncProvider>
                      <RootLayoutNav />
                    </SyncProvider>
                  </RoleProvider>
                </QueryProvider>
              </TermsGate>
            </AuthProvider>
          </DatabaseProvider>
        </ThemeProvider>
      </AndroidKeyboardResize>
    </KeyboardProvider>
  );
}

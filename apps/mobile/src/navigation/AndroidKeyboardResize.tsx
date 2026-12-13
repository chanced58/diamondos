import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';

/**
 * Android with edge-to-edge (mandatory from target API 36, Expo SDK 54) no longer
 * resizes the window for the keyboard (android:windowSoftInputMode="adjustResize"
 * is ignored), so the keyboard covered every input near the bottom of a screen,
 * such as a channel's message box. This restores the old behavior once, for the
 * whole app: the content (tab bar included) is padded by the keyboard's height,
 * read from the window insets by react-native-keyboard-controller. Screens keep
 * their own KeyboardAvoidingView for iOS; on Android they find no overlap left.
 */
export function AndroidKeyboardResize({ children }: { children: ReactNode }) {
  return (
    <KeyboardAvoidingView behavior="padding" enabled={Platform.OS === 'android'} style={{ flex: 1 }}>
      {children}
    </KeyboardAvoidingView>
  );
}

import { use } from 'react';
import { HeaderHeightContext } from 'expo-router/react-navigation';
import { KeyboardAvoidingView, Platform, type ViewProps } from 'react-native';

/**
 * A screen whose bottom edge stays above the keyboard, for screens with an input
 * pinned there, such as a channel's message box.
 *
 * - iOS: KeyboardAvoidingView measures itself from its parent, which starts below
 *   the navigation header, so without the header's height it pads that much too
 *   little and the keyboard covers the input.
 * - Android: AndroidKeyboardResize already pads the whole app. A second view
 *   avoiding the same keyboard adds to its own offset on every frame of the
 *   animation and can end with the input pushed off the screen, so this one does
 *   nothing there.
 */
export function KeyboardAvoidingScreen(props: ViewProps) {
  const headerHeight = use(HeaderHeightContext) ?? 0;
  return (
    <KeyboardAvoidingView
      behavior="padding"
      enabled={Platform.OS === 'ios'}
      keyboardVerticalOffset={headerHeight}
      {...props}
    />
  );
}

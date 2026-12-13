import type { ComponentProps, ReactNode } from 'react';
import { Modal, Platform, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

type ModalProps = ComponentProps<typeof Modal>;

/**
 * Every modal in the app opens through this, never react-native's `Modal`
 * directly (a test enforces it).
 *
 * React Native 0.81 draws every Android Modal edge-to-edge (forced with the
 * app's edge-to-edge, mandatory at target API 36). Its window then neither
 * resizes for the keyboard nor keeps clear of the system bars, so a sheet's
 * fields and Save button sat under the keyboard and its title under the
 * status bar. On Android the content is padded by the system-bar insets (the
 * geometry modals had before edge-to-edge) and by the keyboard, through
 * react-native-keyboard-controller, which tracks the keyboard in Modal windows
 * too. iOS is unchanged.
 */
export function AppModal({ children, ...props }: ModalProps) {
  if (Platform.OS !== 'android') return <Modal {...props}>{children}</Modal>;
  return (
    <Modal {...props}>
      <AndroidModalFrame>{children}</AndroidModalFrame>
    </Modal>
  );
}

function AndroidModalFrame({ children }: { children?: ReactNode }) {
  const insets = useSafeAreaInsets();
  return (
    <View testID="app-modal-android-frame" style={{ flex: 1, paddingTop: insets.top, paddingBottom: insets.bottom }}>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        {children}
      </KeyboardAvoidingView>
    </View>
  );
}

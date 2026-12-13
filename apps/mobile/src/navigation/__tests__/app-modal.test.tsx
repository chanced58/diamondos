import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';
import { render, screen } from '@testing-library/react-native';
import { Modal, Platform, StyleSheet, Text } from 'react-native';

const mockAvoidingView = jest.fn();
jest.mock('react-native-keyboard-controller', () => ({
  KeyboardAvoidingView: (props: { children: React.ReactNode }) => {
    mockAvoidingView(props);
    return props.children;
  },
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 24, bottom: 16, left: 0, right: 0 }),
}));

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { AppModal } = require('../AppModal');

const originalOS = Platform.OS;
afterEach(() => {
  Platform.OS = originalOS;
  mockAvoidingView.mockClear();
});

describe('AppModal', () => {
  it("should keep an Android modal's content out of the system bars and above the keyboard", () => {
    // RN 0.81 draws every Android Modal edge-to-edge, where the window no
    // longer resizes for the keyboard and content runs under the status bar.
    Platform.OS = 'android';
    render(
      <AppModal visible animationType="slide">
        <Text>sheet</Text>
      </AppModal>,
    );

    expect(screen.getByText('sheet')).toBeTruthy();
    expect(StyleSheet.flatten(screen.getByTestId('app-modal-android-frame').props.style)).toMatchObject({
      flex: 1,
      paddingTop: 24,
      paddingBottom: 16,
    });
    expect(mockAvoidingView).toHaveBeenCalledWith(expect.objectContaining({ behavior: 'padding' }));
  });

  it('should pass the modal props through unchanged', () => {
    Platform.OS = 'android';
    const onRequestClose = jest.fn();
    render(
      <AppModal visible transparent animationType="fade" onRequestClose={onRequestClose}>
        <Text>sheet</Text>
      </AppModal>,
    );

    const modal = screen.UNSAFE_getByType(Modal);
    expect(modal.props).toMatchObject({ visible: true, transparent: true, animationType: 'fade', onRequestClose });
  });

  it('should render the content directly on iOS, where nothing changed', () => {
    Platform.OS = 'ios';
    render(
      <AppModal visible>
        <Text>sheet</Text>
      </AppModal>,
    );

    expect(screen.queryByTestId('app-modal-android-frame')).toBeNull();
    expect(mockAvoidingView).not.toHaveBeenCalled();
  });
});

describe('Modal imports', () => {
  const mobileRoot = join(__dirname, '..', '..', '..');

  function sourceFiles(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      if (name === '__tests__' || name === 'node_modules') return [];
      if (statSync(path).isDirectory()) return sourceFiles(path);
      return /\.tsx?$/.test(name) ? [path] : [];
    });
  }

  it("should open every modal through AppModal, never react-native's Modal directly", () => {
    const offenders = ['app', 'src']
      .flatMap((dir) => sourceFiles(join(mobileRoot, dir)))
      .filter((path) => !path.endsWith(join('src', 'navigation', 'AppModal.tsx')))
      .filter((path) => {
        const source = readFileSync(path, 'utf8');
        const reactNativeImports = source.match(/import\s*{[^}]*}\s*from\s*'react-native'/g) ?? [];
        return reactNativeImports.some((line) => /[{\s,]Modal[\s,}]/.test(line));
      })
      .map((path) => relative(mobileRoot, path));

    expect(offenders).toEqual([]);
  });
});

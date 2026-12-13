import { render, screen } from '@testing-library/react-native';
import { Platform, Text } from 'react-native';

const mockAvoidingView = jest.fn();
jest.mock('react-native-keyboard-controller', () => ({
  KeyboardAvoidingView: (props: { children: React.ReactNode }) => {
    mockAvoidingView(props);
    return props.children;
  },
}));

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { AndroidKeyboardResize } = require('../AndroidKeyboardResize');

const originalOS = Platform.OS;
afterEach(() => {
  Platform.OS = originalOS;
  mockAvoidingView.mockClear();
});

describe('AndroidKeyboardResize', () => {
  it('should pad the whole app by the keyboard on Android, where edge-to-edge stopped adjustResize', () => {
    Platform.OS = 'android';

    render(
      <AndroidKeyboardResize>
        <Text>content</Text>
      </AndroidKeyboardResize>,
    );

    expect(screen.getByText('content')).toBeTruthy();
    expect(mockAvoidingView).toHaveBeenCalledWith(
      expect.objectContaining({ behavior: 'padding', enabled: true, style: { flex: 1 } }),
    );
  });

  it('should stay out of the way on iOS, where each screen avoids the keyboard itself', () => {
    Platform.OS = 'ios';

    render(
      <AndroidKeyboardResize>
        <Text>content</Text>
      </AndroidKeyboardResize>,
    );

    expect(mockAvoidingView).toHaveBeenCalledWith(expect.objectContaining({ enabled: false }));
  });
});

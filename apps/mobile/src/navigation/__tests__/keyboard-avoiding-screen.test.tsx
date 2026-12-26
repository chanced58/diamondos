import { act, render, screen } from '@testing-library/react-native';
import { HeaderHeightContext } from 'expo-router/react-navigation';
import { Keyboard, Platform, StyleSheet, Text } from 'react-native';
import { KeyboardAvoidingScreen } from '../KeyboardAvoidingScreen';

const HEADER_HEIGHT = 116;
const TAB_BAR_HEIGHT = 83;
const WINDOW_HEIGHT = 874;
const KEYBOARD_TOP = 538;
/** The screen's area, between the header and the tab bar. Its layout is relative to its parent, so y is 0. */
const SCREEN_HEIGHT = WINDOW_HEIGHT - HEADER_HEIGHT - TAB_BAR_HEIGHT;

const originalOS = Platform.OS;
let showKeyboard: ((event: unknown) => void) | undefined;

beforeEach(() => {
  showKeyboard = undefined;
  jest.spyOn(Keyboard, 'addListener').mockImplementation(((name: string, listener: (event: unknown) => void) => {
    if (name === 'keyboardWillShow' || name === 'keyboardDidShow') showKeyboard = listener;
    return { remove: jest.fn() };
  }) as unknown as typeof Keyboard.addListener);
});
afterEach(() => {
  Platform.OS = originalOS;
  jest.restoreAllMocks();
});

async function openKeyboardOver(os: 'ios' | 'android') {
  Platform.OS = os;
  render(
    <HeaderHeightContext.Provider value={HEADER_HEIGHT}>
      <KeyboardAvoidingScreen testID="screen">
        <Text>composer</Text>
      </KeyboardAvoidingScreen>
    </HeaderHeightContext.Provider>,
  );
  await act(async () => {
    screen.getByTestId('screen').props.onLayout?.({
      persist: () => {},
      nativeEvent: { layout: { x: 0, y: 0, width: 402, height: SCREEN_HEIGHT } },
    });
  });
  await act(async () => {
    showKeyboard?.({
      duration: 0,
      easing: 'keyboard',
      endCoordinates: { screenX: 0, screenY: KEYBOARD_TOP, width: 402, height: WINDOW_HEIGHT - KEYBOARD_TOP },
    });
  });
  return StyleSheet.flatten(screen.getByTestId('screen').props.style);
}

describe('KeyboardAvoidingScreen', () => {
  it('should end the content at the top of the keyboard on iOS, counting the header above the screen', async () => {
    const style = await openKeyboardOver('ios');

    expect(HEADER_HEIGHT + SCREEN_HEIGHT - Number(style.paddingBottom)).toBe(KEYBOARD_TOP);
  });

  it('should leave the size alone on Android, where AndroidKeyboardResize already lifts the whole app', async () => {
    const style = await openKeyboardOver('android');

    expect(style.height).toBeUndefined();
    expect(style.paddingBottom ?? 0).toBe(0);
  });
});

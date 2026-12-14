import { render } from '@testing-library/react-native';
import { Text } from 'react-native';
import { DarkTheme, DefaultTheme, useTheme } from 'expo-router/react-navigation';
import { SEMANTIC_TOKENS } from '@baseball/shared';
import { ThemeScope } from '../../theme/ThemeScope';
import { NavigationThemeProvider } from '../NavigationThemeProvider';
import { navigationThemeFor } from '../navigation-theme';

describe('navigationThemeFor', () => {
  it('should return the default theme untouched for Light', () => {
    expect(navigationThemeFor('light')).toBe(DefaultTheme);
  });

  // expo-router 56 bundles its own React Navigation; Light must stay what
  // @react-navigation/native 7's DefaultTheme painted before the move.
  it("should keep React Navigation 7's Light colors", () => {
    expect(navigationThemeFor('light').dark).toBe(false);
    expect(navigationThemeFor('light').colors).toEqual({
      primary: 'rgb(0, 122, 255)',
      background: 'rgb(242, 242, 242)',
      card: 'rgb(255, 255, 255)',
      text: 'rgb(28, 28, 30)',
      border: 'rgb(216, 216, 216)',
      notification: 'rgb(255, 59, 48)',
    });
  });

  it('should paint the dark background, card, text and border from the tokens', () => {
    const theme = navigationThemeFor('dark');

    expect(theme.dark).toBe(true);
    expect(theme.colors.background).toBe('#0f1115');
    expect(theme.colors.card).toBe('#181b22');
    expect(theme.colors.text).toBe('#e7e9ee');
    expect(theme.colors.border).toBe('#2a2f3a');
    expect(theme.colors.primary).toBe('#60a5fa');
  });

  it('should keep the notification color from the base dark theme', () => {
    expect(navigationThemeFor('dark').colors.notification).toBe(DarkTheme.colors.notification);
  });

  it("should carry React Navigation 7's dark theme fonts for Dark and Dugout", () => {
    expect(navigationThemeFor('dark').fonts).toBe(DarkTheme.fonts);
    expect(navigationThemeFor('dugout').fonts).toBe(DarkTheme.fonts);
  });

  it('should use the dugout tokens for Dugout', () => {
    const theme = navigationThemeFor('dugout');

    expect(theme.dark).toBe(true);
    expect(theme.colors.background).toBe(SEMANTIC_TOKENS.dugout.bg);
    expect(theme.colors.card).toBe(SEMANTIC_TOKENS.dugout.surface);
    expect(theme.colors.primary).toBe(SEMANTIC_TOKENS.dugout['brand-2']);
  });
});

describe('NavigationThemeProvider', () => {
  function Probe({ testID }: { testID: string }) {
    const { colors, dark } = useTheme();
    return <Text testID={testID}>{`${dark}:${String(colors.background)}`}</Text>;
  }

  it('should supply the dark navigation theme inside a dark scope', () => {
    const { getByTestId } = render(
      <ThemeScope theme="dark">
        <NavigationThemeProvider>
          <Probe testID="p" />
        </NavigationThemeProvider>
      </ThemeScope>,
    );

    expect(getByTestId('p').props.children).toBe('true:#0f1115');
  });

  it('should supply the default navigation theme inside a light scope under a dark one', () => {
    const { getByTestId } = render(
      <ThemeScope theme="dark">
        <NavigationThemeProvider>
          <ThemeScope theme="light">
            <NavigationThemeProvider>
              <Probe testID="inner" />
            </NavigationThemeProvider>
          </ThemeScope>
        </NavigationThemeProvider>
      </ThemeScope>,
    );

    expect(getByTestId('inner').props.children).toBe(`false:${String(DefaultTheme.colors.background)}`);
  });
});

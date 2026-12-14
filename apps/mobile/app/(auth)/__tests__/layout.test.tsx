import { render } from '@testing-library/react-native';

const mockRedirect = jest.fn();
jest.mock('expo-router', () => {
  // The navigation theme (src/navigation/) reads React Navigation's themes from expo-router.
  const { DarkTheme, DefaultTheme, ThemeProvider } = jest.requireActual('expo-router');
  return {
    DarkTheme,
    DefaultTheme,
    ThemeProvider,
    Redirect: ({ href }: { href: string }) => {
      mockRedirect(href);
      return null;
    },
    Stack: () => null,
  };
});
const mockUser = { current: null as { id: string } | null };
jest.mock('../../../src/providers/AuthProvider', () => ({ useAuth: () => ({ user: mockUser.current }) }));

// eslint-disable-next-line @typescript-eslint/no-var-requires
const AuthLayout = require('../_layout').default;

describe('AuthLayout', () => {
  it('should send a signed-in user to Home at "/" (a typed route since expo-router 4)', () => {
    mockUser.current = { id: 'u1' };

    render(<AuthLayout />);

    expect(mockRedirect).toHaveBeenCalledWith('/');
  });
});

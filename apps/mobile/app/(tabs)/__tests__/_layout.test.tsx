import { render } from '@testing-library/react-native';

const mockScreens: Record<string, { tabBarBadge?: number | string }> = {};
jest.mock('expo-router', () => {
  const Tabs = ({ children }: { children: import('react').ReactNode }) => children;
  Tabs.Screen = ({ name, options }: { name: string; options: { tabBarBadge?: number | string } }) => {
    mockScreens[name] = options;
    return null;
  };
  return { __esModule: true, Tabs, Redirect: () => null };
});
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('../../../src/providers/AuthProvider', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }));
let mockBadge = 0;
const mockUseUnreadRealtime = jest.fn();
jest.mock('../../../src/features/messaging/use-unread', () => ({
  useUnread: () => ({ badge: mockBadge }),
  useUnreadRealtime: () => mockUseUnreadRealtime(),
}));

// eslint-disable-next-line @typescript-eslint/no-var-requires
const TabLayout = require('../_layout').default;

it('should badge only the Messages tab, with what is unread', () => {
  mockBadge = 3;
  render(<TabLayout />);
  expect(mockScreens.messages.tabBarBadge).toBe(3);
  expect(mockScreens.schedule.tabBarBadge).toBeUndefined();
  expect(mockUseUnreadRealtime).toHaveBeenCalled();
});

it('should show no badge when everything is read', () => {
  mockBadge = 0;
  render(<TabLayout />);
  expect(mockScreens.messages.tabBarBadge).toBeUndefined();
});

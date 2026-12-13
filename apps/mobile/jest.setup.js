// Counter for generating unique UUIDs in tests.
// Using a counter ensures deterministic but unique IDs per call.
// A constant UUID would cause collisions when tests record multiple events,
// resulting in business-logic failures instead of obvious mock issues.
let mockUuidCounter = 0;

jest.mock('expo-crypto', () => ({
  randomUUID: () => {
    const counter = mockUuidCounter++;
    // Format: 00000000-0000-4000-8000-000000000NNN (counter as last 12 hex digits)
    const hex = counter.toString(16).padStart(12, '0');
    return `00000000-0000-4000-8000-${hex}`;
  },
}));

beforeEach(() => {
  mockUuidCounter = 0;
});

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
}));

// jest-expo 52's stub for the native font loader returns undefined from
// getLoadedFonts, which expo-font 13 iterates when @expo/vector-icons checks
// whether its font is loaded. Report fonts as loaded so icons render in tests.
jest.mock('expo-font', () => ({
  ...jest.requireActual('expo-font'),
  isLoaded: () => true,
}));

// react-native-keyboard-controller has no native module under jest; use the
// mock it ships (AppModal and AndroidKeyboardResize import it).
jest.mock('react-native-keyboard-controller', () => require('react-native-keyboard-controller/jest'));

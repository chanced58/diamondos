import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Image, Modal, StyleSheet, View } from 'react-native';
import { ThemeScope } from '../../../theme/ThemeScope';
import { TeamLogo, isDisplayableLogoUrl, isSvgLogoUrl } from '../TeamLogo';

type NetListener = (state: { isConnected: boolean | null; isInternetReachable: boolean | null }) => void;
const mockNetListeners = new Set<NetListener>();
jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  default: {
    addEventListener: (listener: NetListener) => {
      mockNetListeners.add(listener);
      return () => mockNetListeners.delete(listener);
    },
  },
}));
const network = (online: boolean) =>
  act(() => mockNetListeners.forEach((listener) => listener({ isConnected: online, isInternetReachable: online })));

// The SVG renderer is native; a stub records the URL and exposes onError.
jest.mock('react-native-svg', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  const SvgUri = (props: { uri: string; onError?: (error: Error) => void }) =>
    React.createElement(View, { testID: 'svg-logo', ...({ svgUri: props.uri, onSvgError: props.onError } as object) });
  return { __esModule: true, SvgUri };
});

describe('TeamLogo', () => {
  let warn: jest.SpyInstance;
  beforeEach(() => {
    mockNetListeners.clear();
    warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => warn.mockRestore());

  it('should show the logo whole on a chip of the given size', () => {
    render(<TeamLogo uri="https://cdn.example.com/huskies.png?v=1" size={48} testID="logo" />);
    expect(screen.getByTestId('logo').props.style).toMatchObject({ width: 48, height: 48 });
    const image = screen.UNSAFE_getByType(Image);
    expect(image.props.source).toEqual({ uri: 'https://cdn.example.com/huskies.png?v=1' });
    expect(image.props.resizeMode).toBe('contain');
  });

  it("should hold its Light island to the chip's size so it sits beside the team name", () => {
    render(<TeamLogo uri="https://cdn.example.com/huskies.png" size={48} testID="logo" />);
    // The view ThemeScope draws: its own flex 1 and theme variables, then ours.
    const islandView = screen.UNSAFE_getByType(ThemeScope).findAllByType(View)[0];
    const island = StyleSheet.flatten(islandView.props.style);
    // flex 0 replaces ThemeScope's flex 1: with flex still positive, Yoga gave
    // an auto basis 0 and the chip was drawn over the name.
    expect(island).toMatchObject({ flex: 0, width: 48, height: 48 });
    expect(island.flexBasis).toBeUndefined();
  });

  it('should open the logo large when tapped, and close it', () => {
    render(<TeamLogo uri="https://cdn.example.com/huskies.png" size={48} testID="logo" enlargeLabel="Huskies" />);
    expect(screen.queryByTestId('team-logo-enlarged')).toBeNull();

    fireEvent.press(screen.getByRole('imagebutton', { name: 'Huskies logo' }));
    expect(screen.getByTestId('team-logo-enlarged')).toBeTruthy();
    expect(screen.getByText('Huskies')).toBeTruthy();
    const images = screen.UNSAFE_getAllByType(Image);
    expect(images.map((image) => image.props.source)).toEqual([
      { uri: 'https://cdn.example.com/huskies.png' },
      { uri: 'https://cdn.example.com/huskies.png' },
    ]);

    fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByTestId('team-logo-enlarged')).toBeNull();

    // Tapping anywhere on the dimmed screen closes it too.
    fireEvent.press(screen.getByRole('imagebutton', { name: 'Huskies logo' }));
    fireEvent.press(screen.getByTestId('team-logo-enlarged'));
    expect(screen.queryByTestId('team-logo-enlarged')).toBeNull();
  });

  it('should keep the small logo when only the large one fails to load', () => {
    render(<TeamLogo uri="https://cdn.example.com/huskies.png" size={48} testID="logo" enlargeLabel="Huskies" />);
    fireEvent.press(screen.getByRole('imagebutton', { name: 'Huskies logo' }));
    const [, large] = screen.UNSAFE_getAllByType(Image);
    fireEvent(large, 'error', { nativeEvent: { error: 'timeout' } });

    expect(screen.getByText("Couldn't load the logo.")).toBeTruthy();
    expect(screen.getByTestId('logo')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByTestId('team-logo-enlarged')).toBeNull();

    // Opening it again tries the large image again.
    fireEvent.press(screen.getByRole('imagebutton', { name: 'Huskies logo' }));
    expect(screen.queryByText("Couldn't load the logo.")).toBeNull();
    expect(screen.UNSAFE_getAllByType(Image)).toHaveLength(2);
  });

  it('should keep the small SVG logo loaded when the pop-out opens', () => {
    render(<TeamLogo uri="https://cdn.example.com/t1/logo.svg" size={48} testID="logo" enlargeLabel="Huskies" />);
    const thumbnailOnError = screen.getByTestId('svg-logo').props.onSvgError;

    fireEvent.press(screen.getByRole('imagebutton', { name: 'Huskies logo' }));
    // SvgUri fetches again when onError changes; the thumbnail's must not.
    expect(screen.getAllByTestId('svg-logo')[0].props.onSvgError).toBe(thumbnailOnError);
  });

  it('should close the pop-out when the small logo goes, and not reopen it on reconnect', () => {
    render(<TeamLogo uri="https://cdn.example.com/t1/logo.svg" size={48} testID="logo" enlargeLabel="Huskies" />);
    fireEvent.press(screen.getByRole('imagebutton', { name: 'Huskies logo' }));
    act(() => screen.getAllByTestId('svg-logo')[0].props.onSvgError(new Error('offline')));
    expect(screen.queryByTestId('logo')).toBeNull();

    network(false);
    network(true);
    expect(screen.getByTestId('logo')).toBeTruthy();
    expect(screen.queryByTestId('team-logo-enlarged')).toBeNull();
  });

  it('should let screen readers reach the pop-out\'s logo, message and Close button one by one', () => {
    render(<TeamLogo uri="https://cdn.example.com/huskies.png" size={48} testID="logo" enlargeLabel="Huskies" />);
    fireEvent.press(screen.getByRole('imagebutton', { name: 'Huskies logo' }));

    const backdrop = screen.getByTestId('team-logo-enlarged');
    expect(backdrop.props.accessible).toBe(false);
    expect(screen.getByRole('image', { name: 'Huskies logo' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy();

    const [, large] = screen.UNSAFE_getAllByType(Image);
    fireEvent(large, 'error', { nativeEvent: { error: 'timeout' } });
    expect(screen.getByText("Couldn't load the logo.")).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy();
  });

  it('should close the pop-out on Android back', () => {
    render(<TeamLogo uri="https://cdn.example.com/huskies.png" size={48} enlargeLabel="Huskies" />);
    fireEvent.press(screen.getByRole('imagebutton', { name: 'Huskies logo' }));
    const modal = screen.UNSAFE_getByType(Modal);
    act(() => modal.props.onRequestClose());
    expect(screen.queryByTestId('team-logo-enlarged')).toBeNull();
  });

  it('should not be a button without a label to enlarge it under', () => {
    render(<TeamLogo uri="https://cdn.example.com/huskies.png" size={20} testID="logo" />);
    expect(screen.queryByRole('imagebutton')).toBeNull();
  });

  it('should draw an SVG logo with the SVG renderer', () => {
    render(<TeamLogo uri="https://cdn.example.com/t1/logo.svg?v=2" size={48} testID="logo" />);
    expect(screen.getByTestId('svg-logo').props.svgUri).toBe('https://cdn.example.com/t1/logo.svg?v=2');
    expect(screen.UNSAFE_queryByType(Image)).toBeNull();

    act(() => screen.getByTestId('svg-logo').props.onSvgError(new Error('fetch failed')));
    expect(screen.queryByTestId('logo')).toBeNull();
  });

  it("should ignore a late error from the previous team's logo", () => {
    const view = render(<TeamLogo uri="https://cdn.example.com/a/logo.svg" size={48} testID="logo" />);
    const staleOnError = screen.getByTestId('svg-logo').props.onSvgError;

    view.rerender(<TeamLogo uri="https://cdn.example.com/b/logo.svg" size={48} testID="logo" />);
    act(() => staleOnError(new Error('A failed after the switch')));

    expect(screen.getByTestId('svg-logo').props.svgUri).toBe('https://cdn.example.com/b/logo.svg');
  });

  it('should show a new logo after the previous one failed', () => {
    const view = render(<TeamLogo uri="https://cdn.example.com/a.png" size={48} testID="logo" />);
    fireEvent(screen.UNSAFE_getByType(Image), 'error', { nativeEvent: { error: '404' } });
    expect(screen.queryByTestId('logo')).toBeNull();

    view.rerender(<TeamLogo uri="https://cdn.example.com/b.png" size={48} testID="logo" />);
    expect(screen.getByTestId('logo')).toBeTruthy();
  });

  it('should render nothing for a team without a logo', () => {
    render(<TeamLogo uri={null} size={48} testID="logo" />);
    expect(screen.queryByTestId('logo')).toBeNull();
  });

  it('should show the initials of a named team without a logo, not tappable', () => {
    render(<TeamLogo uri={null} size={48} testID="logo" name="Northside Huskies" enlargeLabel="Northside Huskies" />);
    expect(screen.getByText('NH', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.queryByTestId('logo')).toBeNull();
    expect(screen.queryByRole('imagebutton')).toBeNull();
  });

  it('should show the initials while a logo has failed, and the logo again on reconnect', () => {
    render(<TeamLogo uri="https://cdn.example.com/huskies.png" size={48} testID="logo" name="Huskies" />);
    expect(screen.queryByText('HU', { includeHiddenElements: true })).toBeNull();
    fireEvent(screen.UNSAFE_getByType(Image), 'error', { nativeEvent: { error: 'offline' } });
    expect(screen.getByText('HU', { includeHiddenElements: true })).toBeTruthy();

    network(false);
    network(true);
    expect(screen.getByTestId('logo')).toBeTruthy();
    expect(screen.queryByText('HU', { includeHiddenElements: true })).toBeNull();
  });

  it('should drop the chip once the image fails to load', () => {
    render(<TeamLogo uri="https://cdn.example.com/gone.png" size={20} testID="logo" />);
    fireEvent(screen.UNSAFE_getByType(Image), 'error', { nativeEvent: { error: 'offline' } });
    expect(screen.queryByTestId('logo')).toBeNull();
  });

  it('should try a failed logo again when the device comes back online', () => {
    render(<TeamLogo uri="https://cdn.example.com/huskies.png" size={48} testID="logo" />);
    fireEvent(screen.UNSAFE_getByType(Image), 'error', { nativeEvent: { error: 'offline' } });
    expect(screen.queryByTestId('logo')).toBeNull();

    network(false);
    expect(screen.queryByTestId('logo')).toBeNull();
    network(true);
    expect(screen.getByTestId('logo')).toBeTruthy();
    expect(screen.UNSAFE_getByType(Image).props.source).toEqual({ uri: 'https://cdn.example.com/huskies.png' });
    // Showing again, it stops listening until it fails again.
    expect(mockNetListeners.size).toBe(0);
  });

  it('should not retry a failed logo just because the device is online', () => {
    render(<TeamLogo uri="https://cdn.example.com/gone.png" size={48} testID="logo" />);
    fireEvent(screen.UNSAFE_getByType(Image), 'error', { nativeEvent: { error: '404' } });
    network(true);
    expect(screen.queryByTestId('logo')).toBeNull();
  });

  it('should only accept http(s) URLs', () => {
    expect(isDisplayableLogoUrl('https://cdn.example.com/a.png')).toBe(true);
    expect(isDisplayableLogoUrl('http://cdn.example.com/a.png')).toBe(true);
    expect(isDisplayableLogoUrl('file:///etc/passwd')).toBe(false);
    expect(isDisplayableLogoUrl('javascript:alert(1)')).toBe(false);
    expect(isDisplayableLogoUrl('')).toBe(false);
    expect(isDisplayableLogoUrl(undefined)).toBe(false);
  });

  it('should tell an SVG upload by its file name, ignoring the cache-busting query', () => {
    expect(isSvgLogoUrl('https://cdn.example.com/t1/logo.svg?v=123')).toBe(true);
    expect(isSvgLogoUrl('https://cdn.example.com/t1/logo.SVG')).toBe(true);
    expect(isSvgLogoUrl('https://cdn.example.com/t1/logo.png?v=123')).toBe(false);
    expect(isSvgLogoUrl('https://cdn.example.com/t1/logo.png?format=.svg')).toBe(false);
  });
});

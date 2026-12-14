import { fireEvent, render, screen } from '@testing-library/react-native';
import { Image } from 'react-native';
import { TeamLogo, isDisplayableLogoUrl } from '../TeamLogo';

describe('TeamLogo', () => {
  it('should show the logo whole on a chip of the given size', () => {
    render(<TeamLogo uri="https://cdn.example.com/huskies.png?v=1" size={48} testID="logo" />);
    expect(screen.getByTestId('logo').props.style).toMatchObject({ width: 48, height: 48 });
    const image = screen.UNSAFE_getByType(Image);
    expect(image.props.source).toEqual({ uri: 'https://cdn.example.com/huskies.png?v=1' });
    expect(image.props.resizeMode).toBe('contain');
  });

  it('should render nothing for a team without a logo', () => {
    render(<TeamLogo uri={null} size={48} testID="logo" />);
    expect(screen.queryByTestId('logo')).toBeNull();
  });

  it('should drop the chip once the image fails to load', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    render(<TeamLogo uri="https://cdn.example.com/gone.png" size={20} testID="logo" />);
    fireEvent(screen.UNSAFE_getByType(Image), 'error');
    expect(screen.queryByTestId('logo')).toBeNull();
    warn.mockRestore();
  });

  it('should only accept http(s) URLs', () => {
    expect(isDisplayableLogoUrl('https://cdn.example.com/a.png')).toBe(true);
    expect(isDisplayableLogoUrl('http://cdn.example.com/a.png')).toBe(true);
    expect(isDisplayableLogoUrl('file:///etc/passwd')).toBe(false);
    expect(isDisplayableLogoUrl('javascript:alert(1)')).toBe(false);
    expect(isDisplayableLogoUrl('')).toBe(false);
    expect(isDisplayableLogoUrl(undefined)).toBe(false);
  });
});

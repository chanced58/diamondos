import { act, render } from '@testing-library/react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { ActivityIndicator, Platform, TouchableOpacity } from 'react-native';
import { LoadingSpinner } from '@baseball/ui';
import { ThemeScope } from '../../../theme/ThemeScope';
import { DateTimeFields } from '../DateTimeFields';

/** Native controls draw from the OS appearance; these props make them follow the app theme. */

describe('DateTimeFields theming', () => {
  const renderIn = (theme: 'light' | 'dark' | 'dugout') =>
    render(
      <ThemeScope theme={theme}>
        <DateTimeFields date="2026-05-01" time="18:30" onChange={() => {}} />
      </ThemeScope>,
    );

  it('should pin a light iOS picker in Light', () => {
    const { UNSAFE_getAllByType } = renderIn('light');

    for (const picker of UNSAFE_getAllByType(DateTimePicker)) {
      expect(picker.props.themeVariant).toBe('light');
    }
  });

  it.each(['dark', 'dugout'] as const)('should force a dark iOS picker in %s', (theme) => {
    const { UNSAFE_getAllByType } = renderIn(theme);

    const pickers = UNSAFE_getAllByType(DateTimePicker);
    expect(pickers).toHaveLength(2);
    for (const picker of pickers) {
      expect(picker.props.themeVariant).toBe('dark');
    }
  });
});

describe('DateTimeFields picking', () => {
  // datetimepicker 9 deprecates onChange (it warns on every use) for
  // onValueChange and onDismiss.
  it('should report a picked time through onValueChange, not the deprecated onChange', () => {
    const onChange = jest.fn();
    const { UNSAFE_getAllByType } = render(<DateTimeFields date="2026-05-01" time="18:30" onChange={onChange} />);

    const pickers = UNSAFE_getAllByType(DateTimePicker);
    for (const picker of pickers) {
      expect(picker.props.onChange).toBeUndefined();
    }
    act(() => {
      pickers[1].props.onValueChange({ type: 'set', nativeEvent: {} }, new Date(2026, 4, 1, 19, 45));
    });

    expect(onChange).toHaveBeenCalledWith({ date: '2026-05-01', time: '19:45' });
  });
});

describe('DateTimeFields on Android', () => {
  const originalOS = Platform.OS;
  beforeEach(() => {
    Platform.OS = 'android';
  });
  afterEach(() => {
    Platform.OS = originalOS;
  });

  it('should close the picker on dismiss without calling onChange', () => {
    const onChange = jest.fn();
    const { UNSAFE_getAllByType, UNSAFE_queryAllByType } = render(
      <DateTimeFields date="2026-05-01" time="18:30" onChange={onChange} />,
    );
    expect(UNSAFE_queryAllByType(DateTimePicker)).toHaveLength(0);

    act(() => {
      UNSAFE_getAllByType(TouchableOpacity)[1].props.onPress();
    });
    const pickers = UNSAFE_getAllByType(DateTimePicker);
    expect(pickers).toHaveLength(1);
    expect(pickers[0].props.mode).toBe('time');

    act(() => {
      pickers[0].props.onDismiss();
    });

    expect(UNSAFE_queryAllByType(DateTimePicker)).toHaveLength(0);
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('LoadingSpinner color', () => {
  it('should default to the Light brand navy', () => {
    const { UNSAFE_getByType } = render(<LoadingSpinner />);

    expect(UNSAFE_getByType(ActivityIndicator).props.color).toBe('#1e3a8a');
  });

  it('should use the color passed in, full screen too', () => {
    const { UNSAFE_getByType } = render(<LoadingSpinner fullScreen color="#60a5fa" />);

    expect(UNSAFE_getByType(ActivityIndicator).props.color).toBe('#60a5fa');
  });
});

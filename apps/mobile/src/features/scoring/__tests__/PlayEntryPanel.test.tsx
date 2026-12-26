import { render, fireEvent, screen } from '@testing-library/react-native';
import { PlayEntryPanel } from '../PlayEntryPanel';

function renderPanel(overrides: Partial<Parameters<typeof PlayEntryPanel>[0]> = {}) {
  const props = {
    sequence: [6],
    onSequenceChange: jest.fn(),
    lockFirstFielder: true,
    suggestions: [[6, 3]],
    onRecord: jest.fn(),
    ...overrides,
  };
  render(<PlayEntryPanel {...props} />);
  return props;
}

describe('PlayEntryPanel', () => {
  it('should record a suggestion in one tap', () => {
    const props = renderPanel();
    fireEvent.press(screen.getByTestId('suggestion-6-3'));
    expect(props.onRecord).toHaveBeenCalledWith([6, 3], true);
  });

  it('should append fielders and record the built sequence', () => {
    const props = renderPanel();
    fireEvent.press(screen.getByTestId('fielder-4'));
    expect(props.onSequenceChange).toHaveBeenCalledWith([6, 4]);

    screen.rerender(<PlayEntryPanel {...props} sequence={[6, 4, 3]} />);
    expect(screen.getByTestId('play-sequence-readout').props.children).toBe('6-4-3');
    fireEvent.press(screen.getByTestId('play-record'));
    expect(props.onRecord).toHaveBeenCalledWith([6, 4, 3], false);
  });

  it('should leave out the numbered fielders when the field takes their place', () => {
    renderPanel({ showFielderGrid: false });
    expect(screen.queryByTestId('fielder-3')).toBeNull();
    expect(screen.queryByText('OR TAP FIELDERS IN ORDER')).toBeNull();
    expect(screen.getByTestId('play-record')).toBeTruthy();
  });

  it('should leave out Record when it is pinned elsewhere', () => {
    renderPanel({ showRecord: false });
    expect(screen.queryByTestId('play-record')).toBeNull();
    expect(screen.getByTestId('suggestion-6-3')).toBeTruthy();
  });

  it('should give the last fielder a second putout only when asked, and only on a play of several outs', () => {
    const props = renderPanel({ sequence: [6, 3], canRepeatFielder: true });
    fireEvent.press(screen.getByTestId('fielder-3'));
    expect(props.onSequenceChange).toHaveBeenLastCalledWith([6, 3]);
    expect(screen.getByText('1B again')).toBeTruthy();
    fireEvent.press(screen.getByTestId('play-repeat'));
    expect(props.onSequenceChange).toHaveBeenLastCalledWith([6, 3, 3]);

    screen.rerender(<PlayEntryPanel {...props} canRepeatFielder={false} />);
    expect(screen.queryByTestId('play-repeat')).toBeNull();
    screen.rerender(<PlayEntryPanel {...props} canRepeatFielder sequence={[6, 4, 3, 4, 3]} />);
    expect(screen.queryByTestId('play-repeat')).toBeNull();
  });

  it('should keep a locked first fielder on Undo', () => {
    const props = renderPanel();
    fireEvent.press(screen.getByTestId('play-undo'));
    expect(props.onSequenceChange).toHaveBeenCalledWith([6]);
  });

  it('should drop any fielder on Undo when the first is not locked', () => {
    const props = renderPanel({ lockFirstFielder: false });
    fireEvent.press(screen.getByTestId('play-undo'));
    expect(props.onSequenceChange).toHaveBeenCalledWith([]);
  });

  it('should label single-fielder suggestions in scorebook notation', () => {
    renderPanel({ sequence: [8], suggestions: [[8]], labelKind: 'flyout' });
    expect(screen.getByText('F8')).toBeTruthy();
  });

  it('should hide the suggestions when there are none', () => {
    renderPanel({ suggestions: [] });
    expect(screen.queryByText('SUGGESTED')).toBeNull();
  });

  it('should mark the selected kind of out and report a new one', () => {
    const onSelect = jest.fn();
    renderPanel({ outKind: { selected: 'groundout', onSelect } });
    expect(screen.getByTestId('out-kind-groundout').props.accessibilityState).toMatchObject({ selected: true });
    fireEvent.press(screen.getByTestId('out-kind-popout'));
    expect(onSelect).toHaveBeenCalledWith('popout');
  });

  it('should not name a guessed sequence on Record, since it records none', () => {
    renderPanel({ sequence: [7], sequenceIsGuess: true });
    expect(screen.getByText('Record')).toBeTruthy();
    expect(screen.queryByText('Record — 7')).toBeNull();
  });

  it('should not record when Record is disabled', () => {
    const props = renderPanel({ recordDisabled: true });
    fireEvent.press(screen.getByTestId('play-record'));
    expect(props.onRecord).not.toHaveBeenCalled();
  });
});

describe('PlayEntryPanel hard hit row', () => {
  const control = (value: boolean | null = null) => ({ value, onChange: jest.fn() });

  it('should show the hard hit row after the kinds of out', () => {
    renderPanel({ outKind: { selected: null, onSelect: jest.fn() }, hardHit: control() });
    expect(screen.getByText('Hard hit ball?')).toBeTruthy();
    const order = screen
      .getAllByTestId(/^(out-kind-other|hard-hit-yes|hard-hit-no|fielder-1)$/)
      .map((node) => node.props.testID);
    expect([...new Set(order)]).toEqual(['out-kind-other', 'hard-hit-yes', 'hard-hit-no', 'fielder-1']);
  });

  it('should show the row when there are no kinds of out to pick', () => {
    renderPanel({ hardHit: control() });
    expect(screen.getByTestId('hard-hit-yes')).toBeTruthy();
    expect(screen.getByTestId('hard-hit-no')).toBeTruthy();
  });

  it.each([
    ['yes', null, true],
    ['yes', true, null],
    ['yes', false, true],
    ['no', null, false],
    ['no', false, null],
    ['no', true, false],
  ] as const)('should answer a tap on %s when the value is %s with %s', (button, value, next) => {
    const hardHit = control(value);
    renderPanel({ hardHit });
    fireEvent.press(screen.getByTestId(`hard-hit-${button}`));
    expect(hardHit.onChange).toHaveBeenCalledWith(next);
  });

  it.each([
    [true, true, false],
    [false, false, true],
    [null, false, false],
  ] as const)('should mark the buttons selected for a value of %s', (value, yes, no) => {
    renderPanel({ hardHit: control(value) });
    expect(screen.getByTestId('hard-hit-yes').props.accessibilityState).toMatchObject({ selected: yes });
    expect(screen.getByTestId('hard-hit-no').props.accessibilityState).toMatchObject({ selected: no });
  });

  it('should name each button for a screen reader', () => {
    renderPanel({ hardHit: control() });
    expect(screen.getByRole('button', { name: 'Hard hit ball: Yes' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Hard hit ball: No' })).toBeTruthy();
  });

  it.each([undefined, null])('should show no row when the control is %s', (hardHit) => {
    renderPanel({ hardHit });
    expect(screen.queryByText('Hard hit ball?')).toBeNull();
    expect(screen.queryByTestId('hard-hit-yes')).toBeNull();
  });

  it('should record without an answer', () => {
    const props = renderPanel({ hardHit: control(null) });
    expect(screen.getByTestId('play-record').props.accessibilityState).toMatchObject({ disabled: false });
    fireEvent.press(screen.getByTestId('play-record'));
    expect(props.onRecord).toHaveBeenCalledWith([6], false);
  });
});

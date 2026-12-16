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

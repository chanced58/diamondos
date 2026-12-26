import { render, fireEvent, screen } from '@testing-library/react-native';
import { PlaySequenceSheet } from '../PlaySequenceSheet';

function renderSheet(overrides: Partial<Parameters<typeof PlaySequenceSheet>[0]> = {}) {
  const props = {
    visible: true,
    title: 'Runner on 2nd thrown out — who made the play?',
    initialSequence: [] as number[],
    suggestionsFor: jest.fn(() => [] as number[][]),
    onRecord: jest.fn(),
    onCancel: jest.fn(),
    ...overrides,
  };
  render(<PlaySequenceSheet {...props} />);
  return props;
}

describe('PlaySequenceSheet', () => {
  it('should record nothing for an untouched guess', () => {
    const props = renderSheet({ initialSequence: [7], seedIsGuess: true });
    fireEvent.press(screen.getByTestId('play-record'));
    expect(props.onRecord).toHaveBeenCalledWith({ sequence: [], outKind: null });
  });

  it('should count a suggestion tap as confirming the guess', () => {
    const props = renderSheet({
      initialSequence: [7],
      seedIsGuess: true,
      suggestionsFor: jest.fn(() => [[7, 2]]),
    });
    fireEvent.press(screen.getByTestId('suggestion-7-2'));
    expect(props.onRecord).toHaveBeenCalledWith({ sequence: [7, 2], outKind: null });
  });

  it('should count a fielder tap as confirming the guess', () => {
    const props = renderSheet({ initialSequence: [7], seedIsGuess: true });
    fireEvent.press(screen.getByTestId('fielder-2'));
    fireEvent.press(screen.getByTestId('play-record'));
    expect(props.onRecord).toHaveBeenCalledWith({ sequence: [7, 2], outKind: null });
  });

  it('should require a kind when outKindRequired', () => {
    const props = renderSheet({
      outKindRequired: true,
      suggestionsFor: jest.fn((firstFielder: number | null, kind: string | null) =>
        firstFielder === 6 && kind === 'groundout' ? [[6, 3]] : [],
      ),
    });
    fireEvent.press(screen.getByTestId('play-record'));
    expect(props.onRecord).not.toHaveBeenCalled();

    fireEvent.press(screen.getByTestId('out-kind-groundout'));
    expect(screen.queryByTestId('suggestion-6-3')).toBeNull();
    fireEvent.press(screen.getByTestId('fielder-6'));
    fireEvent.press(screen.getByTestId('suggestion-6-3'));
    expect(props.onRecord).toHaveBeenCalledWith({ sequence: [6, 3], outKind: 'groundout' });
  });

  it('should start fresh each time it opens', () => {
    const props = renderSheet({ initialSequence: [] });
    fireEvent.press(screen.getByTestId('fielder-2'));
    screen.rerender(<PlaySequenceSheet {...props} visible={false} />);
    screen.rerender(<PlaySequenceSheet {...props} visible />);
    expect(screen.getByTestId('play-sequence-readout').props.children).toBe('—');
  });

  it('should record once however fast Record is tapped', () => {
    const props = renderSheet({ initialSequence: [2] });
    fireEvent.press(screen.getByTestId('play-record'));
    fireEvent.press(screen.getByTestId('play-record'));
    fireEvent.press(screen.getByTestId('fielder-6'));
    expect(props.onRecord).toHaveBeenCalledTimes(1);
  });

  it('should cancel without recording', () => {
    const props = renderSheet();
    fireEvent.press(screen.getByText('Cancel'));
    expect(props.onCancel).toHaveBeenCalled();
    expect(props.onRecord).not.toHaveBeenCalled();
  });
});

describe('PlaySequenceSheet hard hit row', () => {
  it('should pass the answer through without keeping it or holding Record back', () => {
    const hardHit = { value: null, onChange: jest.fn() };
    const props = renderSheet({ initialSequence: [2], hardHit });
    fireEvent.press(screen.getByTestId('hard-hit-yes'));
    expect(hardHit.onChange).toHaveBeenCalledWith(true);
    expect(screen.getByTestId('hard-hit-yes').props.accessibilityState).toMatchObject({ selected: false });
    fireEvent.press(screen.getByTestId('play-record'));
    expect(props.onRecord).toHaveBeenCalledWith({ sequence: [2], outKind: null });
  });

  it('should show no row without the control, as for a runner putout', () => {
    renderSheet();
    expect(screen.queryByText('Hard hit ball?')).toBeNull();
  });
});

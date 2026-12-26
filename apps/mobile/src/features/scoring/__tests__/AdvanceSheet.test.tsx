import { Alert } from 'react-native';
import { render, fireEvent, screen, act } from '@testing-library/react-native';
import { AdvanceSheet } from '../AdvanceSheet';

type Runner = { base: 1 | 2 | 3; runnerId: string; name: string };

const RUNNER: Runner = { base: 1, runnerId: 'r1', name: 'Alice' };

async function press(testID: string) {
  await act(async () => {
    fireEvent.press(screen.getByTestId(testID));
  });
}

function renderSheet(occupiedBases: Array<1 | 2 | 3> = [1], runner: Runner = RUNNER) {
  const onRecord = jest.fn(() => Promise.resolve());
  const onClose = jest.fn();
  render(<AdvanceSheet runner={runner} occupiedBases={occupiedBases} onRecord={onRecord} onClose={onClose} />);
  return { onRecord, onClose };
}

describe('AdvanceSheet', () => {
  it('should record a wild pitch one base, then offer farther', async () => {
    const { onRecord, onClose } = renderSheet();
    await press('advance-reason-wild_pitch');
    expect(onRecord).toHaveBeenCalledWith({ runnerId: 'r1', fromBase: 1, toBase: 2, choice: 'wild_pitch' });
    expect(screen.getByText('Went farther?')).toBeTruthy();
    expect(screen.getByTestId('advance-farther-3')).toBeTruthy();
    expect(screen.getByTestId('advance-farther-4')).toBeTruthy();

    await press('advance-farther-3');
    expect(onRecord).toHaveBeenLastCalledWith({ runnerId: 'r1', fromBase: 2, toBase: 3, choice: 'wild_pitch' });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByTestId('advance-farther-3')).toBeNull();

    await press('advance-done');
    expect(onClose).toHaveBeenCalled();
  });

  it('should close after a steal without offering farther', async () => {
    const { onRecord, onClose } = renderSheet();
    await press('advance-reason-steal');
    expect(onRecord).toHaveBeenCalledWith({ runnerId: 'r1', fromBase: 1, toBase: 2, choice: 'steal' });
    expect(onClose).toHaveBeenCalled();
    expect(screen.queryByText('Went farther?')).toBeNull();
  });

  it('should ask the fielder for an error and carry it', async () => {
    const { onRecord } = renderSheet();
    await press('advance-reason-error');
    expect(onRecord).not.toHaveBeenCalled();
    await press('advance-error-fielder-6');
    expect(onRecord).toHaveBeenCalledWith({ runnerId: 'r1', fromBase: 1, toBase: 2, choice: 'error', errorBy: 6 });

    // One misplay is one error (OBR 9.12): the extra base carries no second charge.
    await press('advance-farther-4');
    expect(onRecord).toHaveBeenLastCalledWith({ runnerId: 'r1', fromBase: 2, toBase: 4, choice: 'error' });
  });

  it('should move a second runner on an error already charged without charging it again', async () => {
    const { onRecord } = renderSheet();
    await press('advance-reason-error');
    await press('advance-error-already-charged');
    expect(onRecord).toHaveBeenCalledTimes(1);
    expect(onRecord).toHaveBeenCalledWith({ runnerId: 'r1', fromBase: 1, toBase: 2, choice: 'error' });
    expect(screen.getByText('Went farther?')).toBeTruthy();
  });

  it('should record an advance on the throw', async () => {
    const { onRecord } = renderSheet();
    await press('advance-reason-on_play');
    expect(onRecord).toHaveBeenCalledWith({ runnerId: 'r1', fromBase: 1, toBase: 2, choice: 'on_play' });
  });

  it('should not offer a base held by the runner ahead', async () => {
    renderSheet([1, 3]);
    await press('advance-reason-passed_ball');
    expect(screen.queryByTestId('advance-farther-3')).toBeNull();
    expect(screen.queryByTestId('advance-farther-4')).toBeNull();
    expect(screen.getByTestId('advance-done')).toBeTruthy();
  });

  it('should close once a runner from 3rd scores', async () => {
    const { onRecord, onClose } = renderSheet([3], { base: 3, runnerId: 'r3', name: 'Cal' });
    await press('advance-reason-wild_pitch');
    expect(onRecord).toHaveBeenCalledWith({ runnerId: 'r3', fromBase: 3, toBase: 4, choice: 'wild_pitch' });
    expect(onClose).toHaveBeenCalled();
  });

  it('should not advance a runner onto a base the runner ahead holds', async () => {
    const { onRecord } = renderSheet([1, 2]);
    expect(screen.getByText('Move the runner on 2nd first.')).toBeTruthy();
    await press('advance-reason-wild_pitch');
    expect(onRecord).not.toHaveBeenCalled();
  });
});

describe('AdvanceSheet double taps', () => {
  it('should record one run however fast Home is tapped', async () => {
    let finish: () => void = () => {};
    const onRecord = jest.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
    render(<AdvanceSheet runner={{ base: 3, runnerId: 'r3', name: 'Cal' }} occupiedBases={[3]} onRecord={onRecord} onClose={jest.fn()} />);

    await act(async () => {
      fireEvent.press(screen.getByTestId('advance-reason-wild_pitch'));
      fireEvent.press(screen.getByTestId('advance-reason-wild_pitch'));
    });
    await act(async () => finish());

    expect(onRecord).toHaveBeenCalledTimes(1);
  });
});

describe('AdvanceSheet when the write fails', () => {
  it('should tell the scorer and stay on the reasons', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const onRecord = jest.fn(() => Promise.reject(new Error('offline')));
    const onClose = jest.fn();
    render(<AdvanceSheet runner={RUNNER} occupiedBases={[1]} onRecord={onRecord} onClose={onClose} />);

    await press('advance-reason-wild_pitch');

    expect(alert).toHaveBeenCalledWith('Advance not recorded', expect.stringContaining('play feed'));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByText('Went farther?')).toBeNull();
    alert.mockRestore();
    warn.mockRestore();
  });
});

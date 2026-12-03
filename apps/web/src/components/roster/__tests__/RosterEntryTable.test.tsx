/** @jest-environment jsdom */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { RosterEntryRow } from '@baseball/shared';
import { RosterEntryTable } from '../RosterEntryTable';

const push = jest.fn();
let uuidCounter = 0;
Object.defineProperty(globalThis, 'crypto', {
  value: { randomUUID: () => `00000000-0000-4000-8000-${String(++uuidCounter).padStart(12, '0')}` },
  configurable: true,
});
jest.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));

type Props = React.ComponentProps<typeof RosterEntryTable>;
const onSave = jest.fn();

function setup(overrides: Partial<Props> = {}) {
  return render(
    <RosterEntryTable
      kind="team"
      teamName="Falcons"
      isNewTeam
      existing={[]}
      onSave={onSave}
      doneHref="/roster"
      {...overrides}
    />,
  );
}

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

const paste = (label: string, text: string) =>
  fireEvent.paste(screen.getByLabelText(label), { clipboardData: { getData: () => text } });

function upload(file: File) {
  const input = screen.getByLabelText('Upload CSV') as HTMLInputElement;
  fireEvent.change(input, { target: { files: [file] } });
}

const csv = (text: string, name = 'roster.csv') => new File([text], name, { type: 'text/csv' });
const saveButton = () => screen.getByRole('button', { name: /^Save/ });

beforeEach(() => {
  jest.clearAllMocks();
  onSave.mockResolvedValue({ ok: true });
  window.confirm = jest.fn(() => true);
});

describe('RosterEntryTable', () => {
  it('starts with one blank row and Save disabled', () => {
    setup();
    expect(screen.getAllByLabelText(/^First name, row/)).toHaveLength(1);
    expect((saveButton() as HTMLButtonElement).disabled).toBe(true);
    expect(saveButton().textContent).toBe('Save 0 players');
  });

  it('sends only non-blank rows when saving, and opens doneHref', async () => {
    setup();
    type('First name, row 1', 'Sam');
    type('Last name, row 1', 'Lee');
    fireEvent.click(screen.getByRole('button', { name: 'Add row' }));
    expect(saveButton().textContent).toBe('Save 1 player');
    fireEvent.click(saveButton());
    await waitFor(() => expect(push).toHaveBeenCalledWith('/roster'));
    const rows = onSave.mock.calls[0][0] as RosterEntryRow[];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ firstName: 'Sam', lastName: 'Lee' });
    expect((saveButton() as HTMLButtonElement).disabled).toBe(true);
  });

  it('fills the table from a CSV without saving', async () => {
    setup();
    upload(csv('First,Last,#\nSam,Lee,7\nAl,Ng,9\n'));
    await waitFor(() => expect((screen.getByLabelText('First name, row 2') as HTMLInputElement).value).toBe('Al'));
    expect((screen.getByLabelText('Last name, row 1') as HTMLInputElement).value).toBe('Lee');
    expect((screen.getByLabelText('Jersey number, row 1') as HTMLInputElement).value).toBe('7');
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getAllByLabelText(/^First name, row/)).toHaveLength(2);
  });

  it('rejects a file over 1 MB without reading it', () => {
    setup();
    const big = csv('x');
    Object.defineProperty(big, 'size', { value: 1_048_577 });
    const read = jest.spyOn(FileReader.prototype, 'readAsText');
    upload(big);
    expect(read).not.toHaveBeenCalled();
    read.mockRestore();
    expect(screen.getByText('Files can be up to 1 MB.')).toBeTruthy();
  });

  it('shows a message when a file cannot be read', async () => {
    setup();
    const spy = jest.spyOn(FileReader.prototype, 'readAsText').mockImplementation(function (this: FileReader) {
      setTimeout(() => this.onerror?.(new ProgressEvent('error') as ProgressEvent<FileReader>));
    });
    upload(csv('a'));
    expect(await screen.findByText(/could not be read/i)).toBeTruthy();
    spy.mockRestore();
  });

  it('allows choosing the same file again', async () => {
    setup();
    const input = screen.getByLabelText('Upload CSV') as HTMLInputElement;
    const sets: string[] = [];
    Object.defineProperty(input, 'value', { configurable: true, get: () => 'C:\\fakepath\\roster.csv', set: (v: string) => sets.push(v) });
    upload(csv('Sam,Lee\n'));
    await waitFor(() => expect((screen.getByLabelText('First name, row 1') as HTMLInputElement).value).toBe('Sam'));
    expect(sets).toEqual(['']);
  });

  it('refuses more than 100 players and changes nothing', async () => {
    setup();
    type('First name, row 1', 'Keep');
    type('Last name, row 1', 'Me');
    const lines = Array.from({ length: 100 }, (_, i) => `P${i},Q${i}`).join('\n');
    upload(csv(lines));
    expect(await screen.findByText('You can add up to 100 players at a time.')).toBeTruthy();
    expect(screen.getAllByLabelText(/^First name, row/)).toHaveLength(1);
    expect((screen.getByLabelText('First name, row 1') as HTMLInputElement).value).toBe('Keep');
  });

  it('fills rows from pasted text with tabs, after typed rows', () => {
    setup();
    type('First name, row 1', 'Typed');
    type('Last name, row 1', 'One');
    fireEvent.click(screen.getByRole('button', { name: 'Add row' }));
    paste('First name, row 2', 'Sam\tLee\t7\nAl\tNg\t9');
    expect(screen.getAllByLabelText(/^First name, row/)).toHaveLength(3);
    expect((screen.getByLabelText('First name, row 1') as HTMLInputElement).value).toBe('Typed');
    expect((screen.getByLabelText('First name, row 2') as HTMLInputElement).value).toBe('Sam');
    expect((screen.getByLabelText('Last name, row 3') as HTMLInputElement).value).toBe('Ng');
  });

  it('reads pasted last, first lines as names and says so', () => {
    setup();
    paste('First name, row 1', 'Lee, Sam\nDoe, Jane\n');
    expect((screen.getByLabelText('First name, row 1') as HTMLInputElement).value).toBe('Sam');
    expect((screen.getByLabelText('Last name, row 2') as HTMLInputElement).value).toBe('Doe');
    expect(screen.getByText('Row 1: Read as last name, first name.')).toBeTruthy();
  });

  it('lets a single pasted cell (with Excel trailing newline) paste normally', () => {
    setup();
    const event = new Event('paste', { bubbles: true, cancelable: true }) as Event & {
      clipboardData: { getData: () => string };
    };
    event.clipboardData = { getData: () => 'Sam\n' };
    const input = screen.getByLabelText('First name, row 1');
    act(() => {
      input.dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(false);
    expect(screen.getAllByLabelText(/^First name, row/)).toHaveLength(1);
  });

  it('lists parser warnings with the matching table row and ignored columns', () => {
    setup();
    type('First name, row 1', 'Typed');
    type('Last name, row 1', 'One');
    paste('First name, row 1', 'First,Last,Pos,Shoe\nSam,Lee,zzz,10');
    expect(screen.getByText(/Row 2: Position "zzz"/)).toBeTruthy();
    expect(screen.getByText(/Ignored columns: Shoe/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText(/Ignored columns/)).toBeNull();
  });

  it('blocks Save on an error until it is fixed', () => {
    setup();
    type('First name, row 1', 'Sam');
    expect(screen.getByText('Last name is required.')).toBeTruthy();
    expect((saveButton() as HTMLButtonElement).disabled).toBe(true);
    type('Last name, row 1', 'Lee');
    expect((saveButton() as HTMLButtonElement).disabled).toBe(false);
  });

  it('blocks Save on a repeated name until Add anyway is ticked, and clears it when the name changes', () => {
    setup({ existing: [{ firstName: 'Sam', lastName: 'Lee', jersey: null }] });
    type('First name, row 1', 'Sam');
    type('Last name, row 1', 'Lee');
    expect((saveButton() as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByLabelText('Add anyway, row 1'));
    expect((saveButton() as HTMLButtonElement).disabled).toBe(false);
    type('Last name, row 1', 'Lee2');
    type('Last name, row 1', 'Lee');
    expect((screen.getByLabelText('Add anyway, row 1') as HTMLInputElement).checked).toBe(false);
    expect((saveButton() as HTMLButtonElement).disabled).toBe(true);
  });

  it('saves once on a double-click', async () => {
    let finish: (v: { ok: true }) => void = () => undefined;
    onSave.mockReturnValue(new Promise((r) => (finish = r)));
    setup();
    type('First name, row 1', 'Sam');
    type('Last name, row 1', 'Lee');
    const button = saveButton();
    // Both clicks land in one batch, before React re-renders the button as disabled.
    act(() => {
      button.click();
      button.click();
    });
    expect(onSave).toHaveBeenCalledTimes(1);
    await act(async () => finish({ ok: true }));
  });

  it('keeps rows after a failed save, marks the row, and reuses ids on retry', async () => {
    onSave.mockImplementation(async (rows: RosterEntryRow[]) => ({
      ok: false,
      error: 'Jersey 7 is taken.',
      playerId: rows[0].id,
    }));
    setup();
    type('First name, row 1', 'Sam');
    type('Last name, row 1', 'Lee');
    fireEvent.click(saveButton());
    expect(await screen.findByText('Jersey 7 is taken.')).toBeTruthy();
    expect((screen.getByLabelText('First name, row 1') as HTMLInputElement).value).toBe('Sam');
    type('Jersey number, row 1', '8');
    expect(screen.queryByText('Jersey 7 is taken.')).toBeNull();
    onSave.mockResolvedValue({ ok: true });
    fireEvent.click(saveButton());
    await waitFor(() => expect(push).toHaveBeenCalled());
    expect(onSave.mock.calls[1][0][0].id).toBe(onSave.mock.calls[0][0][0].id);
  });

  it('shows a whole-form alert and keeps rows when access is lost', async () => {
    onSave.mockResolvedValue({ ok: false, error: 'You no longer have access to this team.' });
    setup();
    type('First name, row 1', 'Sam');
    type('Last name, row 1', 'Lee');
    fireEvent.click(saveButton());
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('You no longer have access to this team.');
    expect((screen.getByLabelText('First name, row 1') as HTMLInputElement).value).toBe('Sam');
    expect(push).not.toHaveBeenCalled();
  });

  it('shows a friendly message when save throws', async () => {
    onSave.mockRejectedValue(new Error('network'));
    setup();
    type('First name, row 1', 'Sam');
    type('Last name, row 1', 'Lee');
    fireEvent.click(saveButton());
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Something went wrong. Your players are still here. Try again.',
    );
    expect((saveButton() as HTMLButtonElement).disabled).toBe(false);
  });

  it('locks the rows after a save with no answer until a retry proves nothing was saved', async () => {
    onSave
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce({ ok: false, error: 'Try later.', uncertain: true })
      .mockResolvedValueOnce({ ok: false, error: 'Refused.' })
      .mockImplementationOnce(async (rows: RosterEntryRow[]) => ({ ok: false, error: 'Taken.', playerId: rows[0].id }));
    setup();
    type('First name, row 1', 'Sam');
    type('Last name, row 1', 'Lee');
    fireEvent.click(saveButton());
    await screen.findByText(/can't be changed until the save is tried again/);
    const first = () => screen.getByLabelText('First name, row 1') as HTMLInputElement;
    expect(first().disabled).toBe(true);
    fireEvent.click(saveButton());
    await screen.findByText('Try later.');
    expect(first().disabled).toBe(true);
    fireEvent.click(saveButton());
    await screen.findByText('Refused.');
    expect(first().disabled).toBe(true);
    fireEvent.click(saveButton());
    await screen.findByText('Taken.');
    expect(onSave.mock.calls[3][0]).toEqual(onSave.mock.calls[0][0]);
    expect(first().disabled).toBe(false);
  });

  it('locks the rows when the first save fails without saying whether it saved', async () => {
    onSave.mockResolvedValueOnce({ ok: false, error: 'Try later.', uncertain: true });
    setup();
    type('First name, row 1', 'Sam');
    type('Last name, row 1', 'Lee');
    fireEvent.click(saveButton());
    await screen.findByText('Try later.');
    expect((screen.getByLabelText('First name, row 1') as HTMLInputElement).disabled).toBe(true);
  });

  it('marks names as required only on rows in use', () => {
    setup();
    const first = () => screen.getByLabelText('First name, row 1').getAttribute('aria-required');
    expect(first()).toBeNull();
    type('Last name, row 1', 'Lee');
    expect(first()).toBe('true');
  });

  it('shows a message and changes nothing when text has a missing quotation mark', () => {
    setup();
    paste('First name, row 1', 'First,Last\nSam,"Lee\nAl,Ng');
    expect(screen.getByRole('alert').textContent).toMatch(/quotation mark/);
    expect(screen.getAllByLabelText(/^First name, row/)).toHaveLength(1);
  });

  describe('leaving through the app with unsaved rows', () => {
    const onLink = jest.fn((event: Event) => event.preventDefault());
    let link: HTMLAnchorElement;
    beforeEach(() => {
      link = document.createElement('a');
      link.href = '/dashboard';
      link.addEventListener('click', onLink);
      document.body.appendChild(link);
    });
    afterEach(() => link.remove());

    it('asks before following a link, and stays when declined', () => {
      setup();
      fireEvent.click(link);
      expect(window.confirm).not.toHaveBeenCalled();
      type('First name, row 1', 'Sam');
      onLink.mockClear();
      (window.confirm as jest.Mock).mockReturnValue(false);
      fireEvent.click(link);
      expect(window.confirm).toHaveBeenCalledTimes(1);
      expect(onLink).not.toHaveBeenCalled();
      (window.confirm as jest.Mock).mockReturnValue(true);
      fireEvent.click(link);
      expect(onLink).toHaveBeenCalledTimes(1);
    });

    it('asks on Back, stays when declined and goes back when accepted', () => {
      const pushState = jest.spyOn(window.history, 'pushState');
      const back = jest.spyOn(window.history, 'back').mockImplementation(() => undefined);
      setup();
      type('First name, row 1', 'Sam');
      expect(pushState).toHaveBeenCalledTimes(1);
      (window.confirm as jest.Mock).mockReturnValue(false);
      fireEvent.popState(window);
      expect(pushState).toHaveBeenCalledTimes(2);
      expect(back).not.toHaveBeenCalled();
      (window.confirm as jest.Mock).mockReturnValue(true);
      fireEvent.popState(window);
      expect(back).toHaveBeenCalledTimes(1);
      pushState.mockRestore();
      back.mockRestore();
    });

    it('guards Back again after the rows were cleared and the extra entry was left', () => {
      const pushState = jest.spyOn(window.history, 'pushState');
      const back = jest.spyOn(window.history, 'back').mockImplementation(() => undefined);
      setup();
      type('First name, row 1', 'Sam');
      type('First name, row 1', '');
      fireEvent.popState(window);
      expect(window.confirm).not.toHaveBeenCalled();
      expect(back).toHaveBeenCalledTimes(1);
      type('First name, row 1', 'Al');
      expect(pushState).toHaveBeenCalledTimes(2);
      (window.confirm as jest.Mock).mockReturnValue(false);
      fireEvent.popState(window);
      expect(window.confirm).toHaveBeenCalledTimes(1);
      expect(pushState).toHaveBeenCalledTimes(3);
      pushState.mockRestore();
      back.mockRestore();
    });

    it('does not ask after a successful save', async () => {
      setup();
      type('First name, row 1', 'Sam');
      type('Last name, row 1', 'Lee');
      fireEvent.click(saveButton());
      await waitFor(() => expect(push).toHaveBeenCalled());
      fireEvent.click(link);
      fireEvent.popState(window);
      expect(window.confirm).not.toHaveBeenCalled();
    });
  });

  it('shows Step 2 of 2 and Skip for now for a new team, Cancel otherwise', () => {
    const { unmount } = setup();
    expect(screen.getByText('Step 2 of 2')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Skip for now' })).toBeTruthy();
    unmount();
    setup({ isNewTeam: false });
    expect(screen.queryByText('Step 2 of 2')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(window.confirm).not.toHaveBeenCalled();
    expect(push).toHaveBeenCalledWith('/roster');
  });

  it('asks before leaving with unsaved rows, and stays when declined', () => {
    setup();
    type('First name, row 1', 'Sam');
    (window.confirm as jest.Mock).mockReturnValue(false);
    fireEvent.click(screen.getByRole('button', { name: 'Skip for now' }));
    expect(window.confirm).toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });

  it('warns on tab close with unsaved rows only', () => {
    setup();
    const clean = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(clean);
    expect(clean.defaultPrevented).toBe(false);
    type('First name, row 1', 'Sam');
    const dirty = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(dirty);
    expect(dirty.defaultPrevented).toBe(true);
  });

  it('does not warn after a successful save', async () => {
    setup();
    type('First name, row 1', 'Sam');
    type('Last name, row 1', 'Lee');
    fireEvent.click(saveButton());
    await waitFor(() => expect(push).toHaveBeenCalled());
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });

  it('hides graduation year and the switch throw option for an opponent', () => {
    setup({ kind: 'opponent' });
    expect(screen.queryByLabelText('Graduation year, row 1')).toBeNull();
    const throwsSelect = screen.getByLabelText('Throws, row 1');
    expect(within(throwsSelect).queryByRole('option', { name: 'Switch' })).toBeNull();
    const batsSelect = screen.getByLabelText('Bats, row 1');
    expect(within(batsSelect).getByRole('option', { name: 'Switch' })).toBeTruthy();
  });

  it('refuses a paste that would pass 100 players and changes nothing', () => {
    setup();
    type('First name, row 1', 'Keep');
    type('Last name, row 1', 'Me');
    paste('First name, row 1', Array.from({ length: 100 }, (_, i) => `P${i}\tQ${i}`).join('\n'));
    expect(screen.getByRole('alert').textContent).toBe('You can add up to 100 players at a time.');
    expect(screen.getAllByLabelText(/^First name, row/)).toHaveLength(1);
    expect((screen.getByLabelText('First name, row 1') as HTMLInputElement).value).toBe('Keep');
  });

  it('replaces the earlier load warnings with the next load', () => {
    setup();
    paste('First name, row 1', 'First,Last,Pos,Shoe\nSam,Lee,zzz,10');
    expect(screen.getByText(/Ignored columns: Shoe/)).toBeTruthy();
    paste('First name, row 1', 'Al\tNg');
    expect(screen.queryByText(/Ignored columns/)).toBeNull();
    expect(screen.queryByText(/Position "zzz"/)).toBeNull();
  });

  it('drops blank rows between typed rows when text is pasted', () => {
    setup();
    type('First name, row 1', 'A');
    type('Last name, row 1', 'One');
    fireEvent.click(screen.getByRole('button', { name: 'Add row' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add row' }));
    type('First name, row 3', 'C');
    type('Last name, row 3', 'Three');
    paste('First name, row 3', 'D\tFour\nE\tFive');
    const firsts = screen.getAllByLabelText(/^First name, row/).map((el) => (el as HTMLInputElement).value);
    expect(firsts).toEqual(['A', 'C', 'D', 'E']);
  });

  it('keeps Add anyway per row', () => {
    setup();
    fireEvent.click(screen.getByRole('button', { name: 'Add row' }));
    for (const n of [1, 2]) {
      type(`First name, row ${n}`, 'Sam');
      type(`Last name, row ${n}`, 'Lee');
    }
    fireEvent.click(screen.getByLabelText('Add anyway, row 1'));
    expect((screen.getByLabelText('Add anyway, row 1') as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText('Add anyway, row 2') as HTMLInputElement).checked).toBe(false);
    expect((saveButton() as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('Tick "Add anyway" for repeated names to save.')).toBeTruthy();
    expect(screen.queryByText('Fix the errors above to save.')).toBeNull();
  });

  it('moves a load warning with its row and drops it when the row is removed', () => {
    setup();
    paste('First name, row 1', 'Al\tNg\nSam\tLee\t7\tzzz');
    expect(screen.getByText(/Row 2: Position "zzz"/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Remove row 1' }));
    expect(screen.getByText(/Row 1: Position "zzz"/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Remove row 1' }));
    expect(screen.queryByText(/Position "zzz"/)).toBeNull();
  });

  it('skips parsed rows that are entirely blank', () => {
    setup();
    paste('First name, row 1', 'First,Last,Shoe\n,,10\nSam,Lee,9');
    expect(screen.getAllByLabelText(/^First name, row/)).toHaveLength(1);
    expect((screen.getByLabelText('First name, row 1') as HTMLInputElement).value).toBe('Sam');
  });

  it('links a row\'s inputs to its issue text', () => {
    setup();
    type('First name, row 1', 'Sam');
    const input = screen.getByLabelText('First name, row 1');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    const issues = document.getElementById(input.getAttribute('aria-describedby') as string);
    expect(issues?.textContent).toContain('Last name is required.');
  });

  it('locks the table while a file is read, then applies it to the current rows', async () => {
    let finish: () => void = () => undefined;
    const spy = jest.spyOn(FileReader.prototype, 'readAsText').mockImplementation(function (this: FileReader) {
      finish = () => {
        Object.defineProperty(this, 'result', { value: 'Sam,Lee\n' });
        this.onload?.(new ProgressEvent('load') as ProgressEvent<FileReader>);
      };
    });
    setup();
    type('First name, row 1', 'Typed');
    type('Last name, row 1', 'One');
    upload(csv('x'));
    await waitFor(() => expect((screen.getByLabelText('First name, row 1') as HTMLInputElement).disabled).toBe(true));
    expect((screen.getByLabelText('Upload CSV') as HTMLInputElement).disabled).toBe(true);
    expect((saveButton() as HTMLButtonElement).disabled).toBe(true);
    await act(async () => finish());
    expect(screen.getAllByLabelText(/^First name, row/)).toHaveLength(2);
    expect((screen.getByLabelText('First name, row 1') as HTMLInputElement).value).toBe('Typed');
    expect((screen.getByLabelText('First name, row 1') as HTMLInputElement).disabled).toBe(false);
    spy.mockRestore();
  });

  it('drops a read that finishes after the table is gone', async () => {
    let finish: () => void = () => undefined;
    const spy = jest.spyOn(FileReader.prototype, 'readAsText').mockImplementation(function (this: FileReader) {
      finish = () => {
        Object.defineProperty(this, 'result', { value: 'Sam,Lee\n' });
        this.onload?.(new ProgressEvent('load') as ProgressEvent<FileReader>);
      };
    });
    const errors = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const { unmount } = setup();
    upload(csv('x'));
    unmount();
    await act(async () => finish());
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
    spy.mockRestore();
  });

  it('removes a row and always leaves one', () => {
    setup();
    fireEvent.click(screen.getByRole('button', { name: 'Remove row 1' }));
    expect(screen.getAllByLabelText(/^First name, row/)).toHaveLength(1);
  });
});

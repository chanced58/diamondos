/** @jest-environment jsdom */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { PlayingField } from '@/lib/services/playing-fields/playing-fields';
import { FieldList } from '../FieldList';

jest.mock('@/components/maps/AddressAutocomplete', () => ({
  AddressAutocomplete: ({
    name,
    defaultValue,
    forgetPlaceOnEdit,
  }: {
    name: string;
    defaultValue?: string;
    forgetPlaceOnEdit?: boolean;
  }) => (
    <input
      aria-label="Address"
      name={name}
      defaultValue={defaultValue}
      data-forget-place={forgetPlaceOnEdit ? 'yes' : 'no'}
    />
  ),
}));

const field = (id: string, name: string): PlayingField => ({
  id,
  name,
  parkName: null,
  displayName: name,
  address: '1 River Rd',
  latitude: 43.6,
  longitude: -116.2,
  placeId: 'place-1',
  timeZone: 'America/Boise',
  notes: null,
  isActive: true,
  sharedWithOrganization: false,
});

const FIELDS = [field('f1', 'Field 1'), field('f2', 'Field 2')];

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(window, 'confirm').mockReturnValue(true);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('FieldList', () => {
  it('should clear an earlier error once a later action works', async () => {
    const onDeactivate = jest
      .fn()
      .mockResolvedValueOnce('This field has 2 scheduled games. Move or cancel them first.')
      .mockResolvedValueOnce(null);
    const onUpdate = jest.fn().mockResolvedValue(null);
    render(
      <FieldList
        fields={FIELDS}
        canEdit
        onCreate={jest.fn()}
        onUpdate={onUpdate}
        onDeactivate={onDeactivate}
      />,
    );
    fireEvent.click(screen.getAllByRole('button', { name: 'Deactivate' })[0]);
    expect(await screen.findByText(/2 scheduled games/)).toBeTruthy();

    // A successful edit clears it.
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[1]);
    fireEvent.click(screen.getByRole('button', { name: 'Save field' }));
    await waitFor(() => expect(onUpdate).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText(/2 scheduled games/)).toBeNull());
  });

  it('should clear an earlier error once a later deactivate works', async () => {
    const onDeactivate = jest
      .fn()
      .mockResolvedValueOnce('This field has 1 scheduled game. Move or cancel them first.')
      .mockResolvedValueOnce(null);
    render(
      <FieldList
        fields={FIELDS}
        canEdit
        onCreate={jest.fn()}
        onUpdate={jest.fn()}
        onDeactivate={onDeactivate}
      />,
    );
    fireEvent.click(screen.getAllByRole('button', { name: 'Deactivate' })[0]);
    expect(await screen.findByText(/1 scheduled game/)).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'Deactivate' })[1]);
    await waitFor(() => expect(screen.queryByText(/1 scheduled game/)).toBeNull());
  });
});

describe('FieldForm editing', () => {
  it("should never send the browser's zone when an address is retyped without a pick", async () => {
    const onUpdate = jest.fn().mockResolvedValue(null);
    render(
      <FieldList
        fields={FIELDS}
        canEdit
        onCreate={jest.fn()}
        onUpdate={onUpdate}
        onDeactivate={jest.fn()}
      />,
    );
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]);
    await waitFor(() =>
      expect(
        (document.querySelector('input[name="browserTimeZone"]') as HTMLInputElement).value,
      ).not.toBe(''),
    );
    fireEvent.change(screen.getByRole('textbox', { name: 'Address' }), {
      target: { value: '9 Elm St' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save field' }));
    await waitFor(() => expect(onUpdate).toHaveBeenCalled());
    const [, values] = onUpdate.mock.calls[0];
    expect(values).toMatchObject({ address: '9 Elm St', latitude: null, longitude: null });
    expect(values).not.toHaveProperty('browserTimeZone');
  });

  it("should not let an earlier field's save close the editor opened since", async () => {
    let finish: (message: string | null) => void = () => undefined;
    const onUpdate = jest.fn().mockReturnValueOnce(
      new Promise<string | null>((resolve) => {
        finish = resolve;
      }),
    );
    render(
      <FieldList
        fields={FIELDS}
        canEdit
        onCreate={jest.fn()}
        onUpdate={onUpdate}
        onDeactivate={jest.fn()}
      />,
    );
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Save field' }));
    await waitFor(() => expect(onUpdate).toHaveBeenCalledWith('f1', expect.anything()));
    expect((screen.getByRole('button', { name: 'Cancel' }) as HTMLButtonElement).disabled).toBe(
      true,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(screen.getByDisplayValue('Field 2')).toBeTruthy();
    await act(async () => finish(null));
    expect(screen.getByDisplayValue('Field 2')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save field' })).toBeTruthy();
  });

  it("should not let a late save close the same field's editor reopened since", async () => {
    let finish: (message: string | null) => void = () => undefined;
    const onUpdate = jest.fn().mockReturnValueOnce(
      new Promise<string | null>((resolve) => {
        finish = resolve;
      }),
    );
    render(
      <FieldList
        fields={FIELDS}
        canEdit
        onCreate={jest.fn()}
        onUpdate={onUpdate}
        onDeactivate={jest.fn()}
      />,
    );
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Save field' }));
    await waitFor(() => expect(onUpdate).toHaveBeenCalledWith('f1', expect.anything()));

    // Open field 2's editor, then field 1's again, while the first save is pending.
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(screen.getByDisplayValue('Field 2')).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]);
    const nameInput = screen.getByDisplayValue('Field 1');
    fireEvent.change(nameInput, { target: { value: 'Field 1 renamed' } });

    await act(async () => finish(null));
    expect(screen.getByDisplayValue('Field 1 renamed')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save field' })).toBeTruthy();
  });

  it('should ask the address search to forget a picked place once the address is retyped', () => {
    render(
      <FieldList
        fields={FIELDS}
        canEdit
        onCreate={jest.fn()}
        onUpdate={jest.fn()}
        onDeactivate={jest.fn()}
      />,
    );
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]);
    expect(screen.getByLabelText('Address').getAttribute('data-forget-place')).toBe('yes');
  });
});

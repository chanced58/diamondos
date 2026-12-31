/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Feature } from '@baseball/shared';
import { FeatureOverrideRow, type FeatureOverrideRowData } from '../FeatureOverrideRow';
import { setFeatureOverrideAction } from '../../../actions';

jest.mock('../../../actions', () => ({ setFeatureOverrideAction: jest.fn() }));
const refresh = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

const setOverride = setFeatureOverrideAction as jest.Mock;

const UPDATED_AT = '2026-12-03T10:15:00.123456+00:00';

const row = (overrides: Partial<FeatureOverrideRowData> = {}): FeatureOverrideRowData => ({
  feature: Feature.PRACTICE_PLANNING,
  label: 'Practice planning',
  description: 'Practice planning.',
  enforced: true,
  enabled: true,
  source: 'tier',
  sourceName: null,
  sourceEntityType: null,
  playerProDetail: null,
  override: null,
  ...overrides,
});

const renderRow = (data: FeatureOverrideRowData) =>
  render(<FeatureOverrideRow entityType="team" entityId="t1" tierLabel="Starter" row={data} />);

beforeEach(() => {
  jest.clearAllMocks();
  setOverride.mockResolvedValue({ ok: true, data: { updatedAt: UPDATED_AT } });
});

describe('FeatureOverrideRow', () => {
  it('should describe a feature that follows the plan', () => {
    renderRow(row());
    expect(screen.getByText('from Starter tier')).toBeTruthy();
  });

  it("should name another entity's plan when a team gets its tier from its league", () => {
    renderRow(row({ sourceName: 'Metro', sourceEntityType: 'league' }));
    expect(screen.getByText("from league Metro's plan")).toBeTruthy();
    expect(screen.queryByText('from Starter tier')).toBeNull();
  });

  it('should name the plan a tournament gives, since the tournament has none of its own', () => {
    renderRow(row({ sourceName: 'July Cup', sourceEntityType: 'tournament' }));
    expect(screen.getByText('Starter, from tournament July Cup')).toBeTruthy();
  });

  it('should say why a player has Player Pro', () => {
    render(
      <FeatureOverrideRow
        entityType="player"
        entityId="u1"
        tierLabel={null}
        row={row({ source: 'player_pro', playerProDetail: 'Included with Riverside Hawks' })}
      />,
    );
    expect(screen.getByText('Included with Riverside Hawks')).toBeTruthy();
    expect(screen.getByText('✓ on')).toBeTruthy();
  });

  it('should say a feature comes with every league plan', () => {
    renderRow(row({ source: 'league_plan', sourceName: 'Metro', sourceEntityType: 'league' }));
    expect(screen.getByText('with every league plan, from league Metro')).toBeTruthy();
  });

  it('should name where an inherited override comes from', () => {
    renderRow(row({ enabled: true, source: 'inherited_override', sourceName: 'Metro Youth League', sourceEntityType: 'league' }));
    expect(screen.getByText('Force on inherited from league Metro Youth League')).toBeTruthy();
  });

  it('should save Force off with a note and the version of the override it showed', async () => {
    renderRow(
      row({ override: { state: 'on', note: 'Trial', setByName: 'Chance', updatedAt: UPDATED_AT } }),
    );
    fireEvent.change(screen.getByLabelText('Practice planning override'), { target: { value: 'off' } });
    fireEvent.change(screen.getByLabelText('Practice planning note'), { target: { value: 'Abuse report' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(setOverride).toHaveBeenCalledWith({
        entityType: 'team',
        entityId: 't1',
        feature: Feature.PRACTICE_PLANNING,
        state: 'off',
        note: 'Abuse report',
        expectedUpdatedAt: UPDATED_AT,
      }),
    );
  });

  it('should show the conflict message and keep the choice', async () => {
    setOverride.mockResolvedValue({ ok: false, code: 'conflict', error: 'Someone else changed this.' });
    renderRow(row());
    const select = screen.getByLabelText('Practice planning override') as HTMLSelectElement;
    fireEvent.change(select, { target: { value: 'off' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Someone else changed this.')).toBeTruthy();
    expect(select.value).toBe('off');
  });

  it('should send the first save\'s returned version with the second save', async () => {
    const FIRST = '2026-12-04T09:00:00.000001+00:00';
    setOverride.mockResolvedValueOnce({ ok: true, data: { updatedAt: FIRST } });
    renderRow(row());
    fireEvent.change(screen.getByLabelText('Practice planning override'), { target: { value: 'off' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(setOverride).toHaveBeenCalledTimes(1));
    expect(setOverride.mock.calls[0][0]).not.toHaveProperty('expectedUpdatedAt');
    expect(setOverride.mock.calls[0][0]).toMatchObject({ expectAbsent: true });

    await waitFor(() => expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true));
    fireEvent.change(screen.getByLabelText('Practice planning override'), { target: { value: 'on' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(setOverride).toHaveBeenCalledTimes(2));
    expect(setOverride.mock.calls[1][0]).toMatchObject({ state: 'on', expectedUpdatedAt: FIRST });
    expect(setOverride.mock.calls[1][0]).not.toHaveProperty('expectAbsent');
  });

  it('should clear the version once the override follows the plan', async () => {
    setOverride.mockResolvedValueOnce({ ok: true, data: { updatedAt: null } });
    renderRow(row({ override: { state: 'off', note: null, setByName: null, updatedAt: UPDATED_AT } }));
    fireEvent.change(screen.getByLabelText('Practice planning override'), { target: { value: 'follow' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(setOverride).toHaveBeenCalledTimes(1));
    await waitFor(() => expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true));
    fireEvent.change(screen.getByLabelText('Practice planning override'), { target: { value: 'on' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(setOverride).toHaveBeenCalledTimes(2));
    expect(setOverride.mock.calls[1][0]).not.toHaveProperty('expectedUpdatedAt');
    expect(setOverride.mock.calls[1][0]).toMatchObject({ expectAbsent: true });
  });

  it('should send that it showed no override when a draft started from following the plan', async () => {
    renderRow(row());
    fireEvent.change(screen.getByLabelText('Practice planning override'), { target: { value: 'on' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(setOverride).toHaveBeenCalledWith({
        entityType: 'team',
        entityId: 't1',
        feature: Feature.PRACTICE_PLANNING,
        state: 'on',
        note: '',
        expectAbsent: true,
      }),
    );
  });

  it('should keep "no override" as the version when a refresh brings another admin\'s first override over a draft', async () => {
    const { rerender } = renderRow(row());
    fireEvent.change(screen.getByLabelText('Practice planning override'), { target: { value: 'off' } });
    rerender(
      <FeatureOverrideRow
        entityType="team"
        entityId="t1"
        tierLabel="Starter"
        row={row({ source: 'override', override: { state: 'on', note: null, setByName: 'Bo', updatedAt: UPDATED_AT } })}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(setOverride).toHaveBeenCalledTimes(1));
    expect(setOverride.mock.calls[0][0]).toMatchObject({ state: 'off', expectAbsent: true });
    expect(setOverride.mock.calls[0][0]).not.toHaveProperty('expectedUpdatedAt');
  });

  it('should show a feature the app does not check yet without letting it change', () => {
    renderRow(row({ feature: Feature.SPRAY_CHARTS, label: 'Spray charts', enforced: false }));
    expect(screen.getByText('Not enforced yet')).toBeTruthy();
    expect((screen.getByLabelText('Spray charts override') as HTMLSelectElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('should take a refreshed override as its baseline when nothing is drafted', () => {
    const { rerender } = renderRow(row());
    const NEWER = '2026-12-05T08:00:00.000001+00:00';
    rerender(
      <FeatureOverrideRow
        entityType="team"
        entityId="t1"
        tierLabel="Starter"
        row={row({ enabled: false, source: 'override', override: { state: 'off', note: 'Late fee', setByName: 'Bo', updatedAt: NEWER } })}
      />,
    );
    expect((screen.getByLabelText('Practice planning override') as HTMLSelectElement).value).toBe('off');
    expect((screen.getByLabelText('Practice planning note') as HTMLInputElement).value).toBe('Late fee');
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('should keep an unsaved draft and the version it was drafted against when a refresh brings a newer override', async () => {
    const { rerender } = renderRow(
      row({ override: { state: 'on', note: null, setByName: null, updatedAt: UPDATED_AT } }),
    );
    fireEvent.change(screen.getByLabelText('Practice planning note'), { target: { value: 'Draft' } });
    rerender(
      <FeatureOverrideRow
        entityType="team"
        entityId="t1"
        tierLabel="Starter"
        row={row({ override: { state: 'on', note: 'Other admin', setByName: 'Bo', updatedAt: '2026-12-05T08:00:00+00:00' } })}
      />,
    );
    expect((screen.getByLabelText('Practice planning note') as HTMLInputElement).value).toBe('Draft');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(setOverride).toHaveBeenCalledTimes(1));
    expect(setOverride.mock.calls[0][0]).toMatchObject({ note: 'Draft', expectedUpdatedAt: UPDATED_AT });
  });

  it('should say the save may have gone through and reload when the action throws', async () => {
    setOverride.mockRejectedValueOnce(new Error('network'));
    renderRow(row());
    fireEvent.change(screen.getByLabelText('Practice planning override'), { target: { value: 'off' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/may or may not have gone through/)).toBeTruthy();
    expect(refresh).toHaveBeenCalled();
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(false);
  });
});

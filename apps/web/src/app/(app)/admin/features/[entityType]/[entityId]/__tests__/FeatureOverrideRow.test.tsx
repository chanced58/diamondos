/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Feature } from '@baseball/shared';
import { FeatureOverrideRow, type FeatureOverrideRowData } from '../FeatureOverrideRow';
import { setFeatureOverrideAction } from '../../../actions';

jest.mock('../../../actions', () => ({ setFeatureOverrideAction: jest.fn() }));
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: jest.fn() }) }));

const setOverride = setFeatureOverrideAction as jest.Mock;

const UPDATED_AT = '2026-12-03T10:15:00.123456+00:00';

const row = (overrides: Partial<FeatureOverrideRowData> = {}): FeatureOverrideRowData => ({
  feature: Feature.SPRAY_CHARTS,
  label: 'Spray charts',
  description: 'Spray charts.',
  enabled: true,
  source: 'tier',
  sourceName: null,
  sourceEntityType: null,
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

  it('should name where an inherited override comes from', () => {
    renderRow(row({ enabled: true, source: 'inherited_override', sourceName: 'Metro Youth League', sourceEntityType: 'league' }));
    expect(screen.getByText('Force on inherited from league Metro Youth League')).toBeTruthy();
  });

  it('should save Force off with a note and the version of the override it showed', async () => {
    renderRow(
      row({ override: { state: 'on', note: 'Trial', setByName: 'Chance', updatedAt: UPDATED_AT } }),
    );
    fireEvent.change(screen.getByLabelText('Spray charts override'), { target: { value: 'off' } });
    fireEvent.change(screen.getByLabelText('Spray charts note'), { target: { value: 'Abuse report' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(setOverride).toHaveBeenCalledWith({
        entityType: 'team',
        entityId: 't1',
        feature: Feature.SPRAY_CHARTS,
        state: 'off',
        note: 'Abuse report',
        expectedUpdatedAt: UPDATED_AT,
      }),
    );
  });

  it('should show the conflict message and keep the choice', async () => {
    setOverride.mockResolvedValue({ ok: false, code: 'conflict', error: 'Someone else changed this.' });
    renderRow(row());
    const select = screen.getByLabelText('Spray charts override') as HTMLSelectElement;
    fireEvent.change(select, { target: { value: 'off' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Someone else changed this.')).toBeTruthy();
    expect(select.value).toBe('off');
  });
});

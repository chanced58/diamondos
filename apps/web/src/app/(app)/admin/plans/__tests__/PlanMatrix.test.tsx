/** @jest-environment jsdom */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { FEATURE_CATALOG, Feature } from '@baseball/shared';
import type { PlanMatrix as PlanMatrixData } from '@/lib/services/plan-features/plan-matrix';
import { PlanMatrix } from '../PlanMatrix';
import { previewTierFeatureRemovalAction, setTierFeatureAction } from '../actions';

jest.mock('../actions', () => ({
  setTierFeatureAction: jest.fn(),
  previewTierFeatureRemovalAction: jest.fn(),
}));
const refresh = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

const setTier = setTierFeatureAction as jest.Mock;
const preview = previewTierFeatureRemovalAction as jest.Mock;

const matrix = (overrides: Partial<PlanMatrixData> = {}): PlanMatrixData => ({
  features: FEATURE_CATALOG,
  tiers: { free: [], starter: [Feature.PRACTICE_PLANNING], pro: [Feature.PRACTICE_PLANNING, Feature.PLAYER_PRO], all_star: [] },
  warnings: [],
  audit: [],
  leaguePlanFeatures: [Feature.LEAGUE_MANAGEMENT],
  ...overrides,
});

const cell = (tier: string, label: string): HTMLInputElement =>
  screen.getByRole('checkbox', { name: `${label} on ${tier}` }) as HTMLInputElement;

beforeEach(() => {
  jest.clearAllMocks();
  setTier.mockResolvedValue({ ok: true, data: { changed: true } });
});

describe('PlanMatrix', () => {
  it('should say what every paid league plan adds, whatever its tier', () => {
    render(<PlanMatrix matrix={matrix()} />);
    expect(screen.getByText('Every paid league and organization plan also includes: League management.')).toBeTruthy();
  });

  it('should save a checked cell at once', async () => {
    render(<PlanMatrix matrix={matrix()} />);
    fireEvent.click(cell('Free', 'Practice planning'));
    await waitFor(() =>
      expect(setTier).toHaveBeenCalledWith({ tier: 'free', feature: Feature.PRACTICE_PLANNING, included: true }),
    );
    expect(preview).not.toHaveBeenCalled();
  });

  it('should confirm with the preview count before an unchecked cell is saved', async () => {
    preview.mockResolvedValue({ ok: true, data: { affected: 7, graceDays: null } });
    render(<PlanMatrix matrix={matrix()} />);
    fireEvent.click(cell('Starter', 'Practice planning'));
    expect(await screen.findByText(/Remove Practice planning from Starter\?/)).toBeTruthy();
    expect(screen.getByText(/7 customers lose it\./)).toBeTruthy();
    expect(setTier).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() =>
      expect(setTier).toHaveBeenCalledWith({ tier: 'starter', feature: Feature.PRACTICE_PLANNING, included: false }),
    );
  });

  it('should save nothing when the confirm is cancelled', async () => {
    preview.mockResolvedValue({ ok: true, data: { affected: 1, graceDays: null } });
    render(<PlanMatrix matrix={matrix()} />);
    fireEvent.click(cell('Starter', 'Practice planning'));
    expect(await screen.findByText(/1 customer loses it\./)).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(setTier).not.toHaveBeenCalled();
    expect(cell('Starter', 'Practice planning').checked).toBe(true);
  });

  it('should mention grace days when the preview carries them', async () => {
    preview.mockResolvedValue({ ok: true, data: { affected: 2, graceDays: 30 } });
    render(<PlanMatrix matrix={matrix()} />);
    fireEvent.click(cell('Pro', 'Player Pro'));
    expect(await screen.findByText(/keep Player Pro for up to 30 days of grace/)).toBeTruthy();
  });

  it('should show a save error next to the cell and leave it unchanged', async () => {
    setTier.mockResolvedValue({ ok: false, code: 'failed', error: 'Could not save.' });
    render(<PlanMatrix matrix={matrix()} />);
    fireEvent.click(cell('Free', 'Practice planning'));
    expect(await screen.findByText('Could not save.')).toBeTruthy();
    expect(cell('Free', 'Practice planning').checked).toBe(false);
  });

  it('should label a feature the app does not check yet and lock its cells', () => {
    // Every catalog feature is enforced today; mark one as not to test the lock.
    const features = FEATURE_CATALOG.map((entry) =>
      entry.key === Feature.SPRAY_CHARTS ? { ...entry, enforced: false } : entry,
    );
    render(<PlanMatrix matrix={matrix({ features, tiers: { free: [], starter: [Feature.SPRAY_CHARTS], pro: [], all_star: [] } })} />);
    expect(screen.getAllByText('Not enforced yet').length).toBe(1);
    expect(cell('Starter', 'Spray charts').disabled).toBe(true);
    fireEvent.click(cell('Starter', 'Spray charts'));
    expect(preview).not.toHaveBeenCalled();
    expect(cell('Starter', 'Practice planning').disabled).toBe(false);
  });

  it('should flag a feature a higher tier lacks', () => {
    render(
      <PlanMatrix
        matrix={matrix({
          tiers: { free: [], starter: [Feature.PRACTICE_PLANNING], pro: [], all_star: [] },
          warnings: [{ feature: Feature.PRACTICE_PLANNING, lowerTier: 'starter', higherTier: 'pro' }],
        })}
      />,
    );
    expect(screen.getByTitle('Included in Starter but not in Pro')).toBeTruthy();
  });

  it('should list recent changes', () => {
    render(
      <PlanMatrix
        matrix={matrix({
          audit: [
            {
              id: 1,
              occurredAt: '2026-12-10T12:00:00Z',
              actorName: 'Ada Admin',
              action: 'tier_feature_added',
              tier: 'starter',
              entityType: null,
              entityId: null,
              entityName: null,
              feature: Feature.PRACTICE_PLANNING,
              featureLabel: 'Practice planning',
              enabled: null,
              note: null,
            },
          ],
        })}
      />,
    );
    expect(screen.getByText('Ada Admin')).toBeTruthy();
    expect(screen.getByText('Added Practice planning to Starter')).toBeTruthy();
  });

  it('should show a refreshed matrix with another cell changed', () => {
    const { rerender } = render(<PlanMatrix matrix={matrix()} />);
    expect(cell('Free', 'Practice planning').checked).toBe(false);
    rerender(
      <PlanMatrix
        matrix={matrix({ tiers: { free: [Feature.PRACTICE_PLANNING], starter: [Feature.PRACTICE_PLANNING], pro: [Feature.PRACTICE_PLANNING], all_star: [Feature.PRACTICE_PLANNING] } })}
      />,
    );
    expect(cell('Free', 'Practice planning').checked).toBe(true);
    expect(cell('Pro', 'Player Pro').checked).toBe(false);
  });

  it('should hold every cell while a save is out and take no second request', async () => {
    let finish: (value: unknown) => void = () => undefined;
    setTier.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    render(<PlanMatrix matrix={matrix()} />);
    fireEvent.click(cell('Free', 'Practice planning'));
    await waitFor(() => expect(cell('Starter', 'Practice planning').disabled).toBe(true));
    fireEvent.click(cell('Starter', 'Practice planning'));
    expect(preview).not.toHaveBeenCalled();

    await act(async () => finish({ ok: true, data: { changed: true } }));
    expect(cell('Starter', 'Practice planning').disabled).toBe(false);
    expect(cell('Free', 'Practice planning').checked).toBe(true);
  });

  it('should show an error on the cell and reload when the save throws', async () => {
    setTier.mockRejectedValueOnce(new Error('network'));
    render(<PlanMatrix matrix={matrix()} />);
    fireEvent.click(cell('Free', 'Practice planning'));
    expect(await screen.findByText(/Could not reach the server/)).toBeTruthy();
    expect(refresh).toHaveBeenCalled();
    expect(cell('Free', 'Practice planning').checked).toBe(false);
    expect(cell('Free', 'Practice planning').disabled).toBe(false);
  });

  it('should show an error on the cell when the removal preview throws', async () => {
    preview.mockRejectedValueOnce(new Error('network'));
    render(<PlanMatrix matrix={matrix()} />);
    fireEvent.click(cell('Starter', 'Practice planning'));
    expect(await screen.findByText(/Could not reach the server/)).toBeTruthy();
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
});

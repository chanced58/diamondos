/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { FEATURE_CATALOG, Feature } from '@baseball/shared';
import type { PlanMatrix as PlanMatrixData } from '@/lib/services/plan-features/plan-matrix';
import { PlanMatrix } from '../PlanMatrix';
import { previewTierFeatureRemovalAction, setTierFeatureAction } from '../actions';

jest.mock('../actions', () => ({
  setTierFeatureAction: jest.fn(),
  previewTierFeatureRemovalAction: jest.fn(),
}));
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: jest.fn() }) }));

const setTier = setTierFeatureAction as jest.Mock;
const preview = previewTierFeatureRemovalAction as jest.Mock;

const matrix = (overrides: Partial<PlanMatrixData> = {}): PlanMatrixData => ({
  features: FEATURE_CATALOG,
  tiers: { free: [], starter: [Feature.SPRAY_CHARTS], pro: [Feature.SPRAY_CHARTS, Feature.PLAYER_PRO] },
  warnings: [],
  audit: [],
  ...overrides,
});

const cell = (tier: string, label: string): HTMLInputElement =>
  screen.getByRole('checkbox', { name: `${label} on ${tier}` }) as HTMLInputElement;

beforeEach(() => {
  jest.clearAllMocks();
  setTier.mockResolvedValue({ ok: true, data: { changed: true } });
});

describe('PlanMatrix', () => {
  it('should save a checked cell at once', async () => {
    render(<PlanMatrix matrix={matrix()} />);
    fireEvent.click(cell('Free', 'Spray charts'));
    await waitFor(() =>
      expect(setTier).toHaveBeenCalledWith({ tier: 'free', feature: Feature.SPRAY_CHARTS, included: true }),
    );
    expect(preview).not.toHaveBeenCalled();
  });

  it('should confirm with the preview count before an unchecked cell is saved', async () => {
    preview.mockResolvedValue({ ok: true, data: { affected: 7, graceDays: null } });
    render(<PlanMatrix matrix={matrix()} />);
    fireEvent.click(cell('Starter', 'Spray charts'));
    expect(await screen.findByText(/Remove Spray charts from Starter\?/)).toBeTruthy();
    expect(screen.getByText(/Up to 7 customers on Starter lose it\./)).toBeTruthy();
    expect(setTier).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() =>
      expect(setTier).toHaveBeenCalledWith({ tier: 'starter', feature: Feature.SPRAY_CHARTS, included: false }),
    );
  });

  it('should save nothing when the confirm is cancelled', async () => {
    preview.mockResolvedValue({ ok: true, data: { affected: 1, graceDays: null } });
    render(<PlanMatrix matrix={matrix()} />);
    fireEvent.click(cell('Starter', 'Spray charts'));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(setTier).not.toHaveBeenCalled();
    expect(cell('Starter', 'Spray charts').checked).toBe(true);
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
    fireEvent.click(cell('Free', 'Spray charts'));
    expect(await screen.findByText('Could not save.')).toBeTruthy();
    expect(cell('Free', 'Spray charts').checked).toBe(false);
  });

  it('should flag a feature a higher tier lacks', () => {
    render(
      <PlanMatrix
        matrix={matrix({
          tiers: { free: [], starter: [Feature.SPRAY_CHARTS], pro: [] },
          warnings: [{ feature: Feature.SPRAY_CHARTS, lowerTier: 'starter', higherTier: 'pro' }],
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
              feature: Feature.SPRAY_CHARTS,
              featureLabel: 'Spray charts',
              enabled: null,
              note: null,
            },
          ],
        })}
      />,
    );
    expect(screen.getByText('Ada Admin')).toBeTruthy();
    expect(screen.getByText('Added Spray charts to Starter')).toBeTruthy();
  });
});

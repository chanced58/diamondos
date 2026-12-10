/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';
import { PlayerAdminRow, type PlayerAdminRowData } from '../PlayerAdminRow';

jest.mock('../actions', () => ({ activatePlayerProAction: jest.fn(), deactivatePlayerProAction: jest.fn() }));

const data = (overrides: Partial<PlayerAdminRowData> = {}): PlayerAdminRowData => ({
  userId: 'u1',
  handle: 'jamie',
  firstName: 'Jamie',
  lastName: 'Ortiz',
  email: 'jamie@example.com',
  isPublic: true,
  isPro: false,
  coverage: null,
  coveredPro: false,
  overriddenOff: false,
  createdAt: '2026-12-01T00:00:00Z',
  ...overrides,
});

const renderRow = (row: PlayerAdminRowData) =>
  render(
    <table>
      <tbody>
        <PlayerAdminRow row={row} />
      </tbody>
    </table>,
  );

describe('PlayerAdminRow tier badge', () => {
  it('should show Pro for an own subscription', () => {
    renderRow(data({ isPro: true }));
    expect(screen.getByText('Pro')).toBeTruthy();
  });

  it('should show Pro for roster coverage', () => {
    renderRow(data({ coveredPro: true, coverage: 'Included with Hawks' }));
    expect(screen.getByText('Pro')).toBeTruthy();
  });

  it('should show Free, not Pro, for a player an override forces off', () => {
    renderRow(data({ isPro: true, overriddenOff: true, coverage: 'Removed by admin override' }));
    expect(screen.queryByText('Pro')).toBeNull();
    expect(screen.getByText('Free')).toBeTruthy();
  });
});

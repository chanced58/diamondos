/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { PlayerDevelopment } from '@baseball/shared';
import { GoalForm } from '../GoalForm';
import { PersonalGoalsCard } from '../PersonalGoalsCard';
import { GENERIC_ERROR } from '../ui';
import { useUndo } from '../use-undo';

jest.mock('@/app/(app)/teams/[teamId]/roster/[playerId]/development-actions', () => ({
  createPersonalGoalAction: jest.fn(),
  updatePersonalGoalAction: jest.fn().mockResolvedValue({ ok: true }),
  deletePersonalGoalAction: jest.fn(),
  setPersonalGoalsHiddenAction: jest.fn(),
}));

describe('GoalForm when the save throws', () => {
  it('should clear the saving state and show the generic error', async () => {
    const onSubmit = jest.fn().mockRejectedValue(new Error('network'));
    render(<GoalForm mode="personal" initial={{ title: 'Run faster' }} onSubmit={onSubmit} onCancel={jest.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Save goal' }));
    expect((await screen.findByRole('alert')).textContent).toBe(GENERIC_ERROR);
    expect((screen.getByRole('button', { name: 'Save goal' }) as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByRole('button', { name: 'Cancel' }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('PersonalGoalsCard when onChanged throws', () => {
  const data: PlayerDevelopment['personalGoals'] = {
    state: 'shown',
    goals: [{
      id: '33333333-3333-4333-8333-333333333333', title: 'Run faster', details: null, targetDate: null,
      status: 'active', updatedAt: '2026-12-01T00:00:00Z', canEdit: true,
    }],
    canAdd: true, canHide: false, hidden: false,
  };

  it('should re-enable the controls and show the generic error', async () => {
    const onChanged = jest.fn().mockRejectedValue(new Error('refresh failed'));
    render(
      <PersonalGoalsCard
        firstName="Sam"
        playerUserId="44444444-4444-4444-8444-444444444444"
        scope={{ teamId: '11111111-1111-4111-8111-111111111111', playerId: '22222222-2222-4222-8222-222222222222' }}
        data={data}
        onChanged={onChanged}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Mark achieved' }));
    expect((await screen.findByRole('alert')).textContent).toBe(GENERIC_ERROR);
    await waitFor(() => expect((screen.getByRole('button', { name: 'Edit' }) as HTMLButtonElement).disabled).toBe(false));
  });
});

describe('useUndo when restore throws', () => {
  function Harness({ restore }: { restore: () => Promise<string | null> }) {
    const { offerUndo, notice } = useUndo();
    return (
      <div>
        <button type="button" onClick={() => offerUndo({ label: 'Deleted it.', restore })}>offer</button>
        {notice}
      </div>
    );
  }

  it('should show the generic error instead of failing silently', async () => {
    render(<Harness restore={jest.fn().mockRejectedValue(new Error('network'))} />);
    fireEvent.click(screen.getByRole('button', { name: 'offer' }));
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect((await screen.findByRole('alert')).textContent).toBe(GENERIC_ERROR);
  });
});

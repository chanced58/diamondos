'use client';

import type { JSX } from 'react';
import { useRouter } from 'next/navigation';
import type { PersonalGoal } from '@baseball/shared';
import { PersonalGoalsCard, type AccountTeam } from '@/components/player-development/PersonalGoalsCard';

interface Props {
  playerUserId: string;
  goals: PersonalGoal[];
  teams: AccountTeam[];
  canHide: boolean;
}

/** The player's own personal goals, with a hide or show switch per team. */
export function AccountGoals({ playerUserId, goals, teams, canHide }: Props): JSX.Element {
  const router = useRouter();
  return (
    <PersonalGoalsCard
      firstName="You"
      playerUserId={playerUserId}
      scope={null}
      data={{ state: 'shown', goals, canAdd: true, canHide, hidden: false }}
      teams={teams}
      onChanged={() => router.refresh()}
    />
  );
}

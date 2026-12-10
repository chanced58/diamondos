'use client';

import type { JSX } from 'react';
import { useState } from 'react';
import type { PlayerDevelopment } from '@baseball/shared';
import { loadDevelopmentAction } from '@/app/(app)/teams/[teamId]/roster/[playerId]/development-actions';
import { NotesThread, type AboutOption } from './NotesThread';
import { PersonalGoalsCard } from './PersonalGoalsCard';
import { SeasonGoalsCard } from './SeasonGoalsCard';
import { FIELD, GENERIC_ERROR } from './ui';

interface Props {
  initial: PlayerDevelopment;
  teamId: string;
  playerId: string;
}

export function GoalsAndNotes({ initial, teamId, playerId }: Props): JSX.Element {
  const [data, setData] = useState(initial);
  const [error, setError] = useState<string | null>(null);

  async function refresh(seasonId: string | null = data.seasonId): Promise<void> {
    try {
      const result = await loadDevelopmentAction({ teamId, playerId, ...(seasonId ? { seasonId } : {}) });
      if (result.ok) {
        setData(result.data);
        setError(null);
      } else {
        setError(result.error);
      }
    } catch {
      setError(GENERIC_ERROR);
    }
  }

  const aboutOptions: AboutOption[] = [
    ...data.seasonGoals.map((goal) => ({ value: `season:${goal.id}`, label: goal.title })),
    ...data.personalGoals.goals.map((goal) => ({ value: `personal:${goal.id}`, label: goal.title })),
  ];
  const { firstName } = data.player;

  return (
    <section className="mb-8" aria-label="Goals & notes">
      <div className="flex items-center justify-between gap-3 mb-4">
        <h2 className="text-base font-semibold text-gray-900">Goals &amp; notes</h2>
        {data.seasons.length > 0 && (
          <label className="flex items-center gap-2 text-sm text-gray-600">
            Season
            <select
              className={`${FIELD} w-auto`}
              value={data.seasonId ?? ''}
              onChange={(event) => refresh(event.target.value || null)}
            >
              {data.seasons.map((season) => <option key={season.id} value={season.id}>{season.name}</option>)}
            </select>
          </label>
        )}
      </div>
      {error && <p role="alert" className="mb-3 text-sm text-red-600">{error}</p>}

      <div className="space-y-4">
        <SeasonGoalsCard
          teamId={teamId}
          playerId={playerId}
          seasonId={data.seasonId}
          goals={data.seasonGoals}
          canAdd={data.can.addSeasonGoal}
          isCoach={data.can.isCoach}
          onChanged={() => refresh()}
        />
        <PersonalGoalsCard
          firstName={firstName}
          playerUserId={data.player.userId ?? ''}
          scope={{ teamId, playerId }}
          data={data.personalGoals}
          onChanged={() => refresh()}
        />
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
          <NotesThread
            teamId={teamId}
            playerId={playerId}
            section="shared"
            page={data.sharedNotes}
            canPost={data.can.addSharedNote}
            goals={aboutOptions}
            onChanged={() => refresh()}
          />
          {data.coachNotes && (
            <NotesThread
              teamId={teamId}
              playerId={playerId}
              section="coach"
              page={data.coachNotes}
              canPost
              goals={aboutOptions}
              onChanged={() => refresh()}
            />
          )}
        </div>
      </div>
    </section>
  );
}

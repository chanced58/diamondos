import type { JSX } from 'react';
import { ScoringBoard } from '@/app/(app)/games/[gameId]/score/ScoringBoard';
import {
  DEMO_GAME,
  DEMO_LINEUP,
  DEMO_OPPONENT_LINEUP,
  DEMO_INITIAL_EVENTS,
} from '@/lib/demo/scorekeeper';

export const metadata = {
  title: 'Try scorekeeping',
  description: 'Practice pitch-by-pitch baseball scorekeeping with InningLink’s interactive demo game.',
};

export default function ScorekeeperDemoPage(): JSX.Element {
  return (
    <main className="min-h-screen bg-app-bg">
      <ScoringBoard
        game={DEMO_GAME}
        lineup={DEMO_LINEUP}
        opponentLineup={DEMO_OPPONENT_LINEUP}
        initialEvents={DEMO_INITIAL_EVENTS}
        currentUserId="demo"
        isCoach={true}
        isDemo={true}
        inheritDemoAppearance
        backHref="/"
      />
    </main>
  );
}

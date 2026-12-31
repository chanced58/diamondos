import type { JSX } from 'react';
import { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/stateless-client';
import { Feature, POSITION_ABBREVIATIONS } from '@baseball/shared';
import { createServerClient } from '@/lib/supabase/server';
import { getActiveTeam } from '@/lib/active-team';
import { getTeamFeatures } from '@/lib/features/effective-features';
import { planRefusalMessage } from '@/lib/services/plan-gate';
import { loadGoalsChoices } from '@/lib/player-development/goals-choices';
import { goalsLanding } from '@/lib/player-development/goals-landing';

export const metadata: Metadata = { title: 'Goals & notes' };
export const dynamic = 'force-dynamic';

function Heading({ teamName }: { teamName: string }): JSX.Element {
  return (
    <>
      <h1 className="text-xl font-semibold text-gray-900 mb-1">Goals &amp; notes</h1>
      <p className="text-sm text-gray-500 mb-5">{teamName}</p>
    </>
  );
}

/** The active team's goals and notes: a player or a parent of one child goes straight to them, everyone else picks. */
export default async function GoalsPage(): Promise<JSX.Element> {
  const { data: { user } } = await createServerClient().auth.getUser();
  if (!user) redirect('/login');

  const activeTeam = await getActiveTeam(createServerClient(), user.id);
  if (!activeTeam) notFound();

  const features = await getTeamFeatures(activeTeam.id);
  if (!features.has(Feature.PLAYER_DEVELOPMENT)) {
    return (
      <div className="p-8 max-w-2xl">
        <Heading teamName={activeTeam.name} />
        <p className="text-sm text-gray-500">{planRefusalMessage(Feature.PLAYER_DEVELOPMENT)}</p>
      </div>
    );
  }

  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const loaded = await loadGoalsChoices(db, user.id, activeTeam.id);
  if (!loaded) {
    return (
      <div className="p-8 max-w-2xl">
        <Heading teamName={activeTeam.name} />
        <p className="text-sm text-red-600">Could not load players. Try again.</p>
      </div>
    );
  }

  const landing = goalsLanding(loaded.choices, loaded.seesEveryPlayer);
  if (landing.kind === 'redirect') redirect(`/goals/${landing.playerId}`);

  return (
    <div className="p-8 max-w-2xl">
      <Heading teamName={activeTeam.name} />
      {landing.kind === 'empty' ? (
        <p className="text-sm text-gray-500">There are no players&apos; goals for you to open on this team.</p>
      ) : (
        <ul className="bg-white rounded-xl border border-gray-200 divide-y divide-gray-100 overflow-hidden">
          {landing.choices.map((choice) => (
            <li key={choice.playerId}>
              <Link
                href={`/goals/${choice.playerId}`}
                className="flex items-center gap-3 px-4 py-3 text-sm text-gray-900 hover:bg-gray-50"
              >
                <span className="w-8 font-mono text-gray-500">{choice.jerseyNumber ?? '—'}</span>
                <span className="font-medium">
                  {choice.lastName}, {choice.firstName}
                </span>
                <span className="text-gray-500">{(choice.position && POSITION_ABBREVIATIONS[choice.position]) || ''}</span>
                <span className="ml-auto text-xs text-brand-700">Open →</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

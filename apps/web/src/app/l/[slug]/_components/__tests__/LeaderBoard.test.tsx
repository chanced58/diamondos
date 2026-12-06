/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';
import type { LeaderHomeRow } from '@/lib/league-home/load';
import { LeaderBoard } from '../LeaderBoard';
import { Spotlights } from '../Spotlights';

const row = (over: Partial<LeaderHomeRow>): LeaderHomeRow => ({
  id: 'p1',
  name: 'Pat P.',
  value: 0.4,
  qualifierValue: 30,
  rank: 1,
  ours: false,
  prevRank: null,
  ...over,
});

describe('LeaderBoard links', () => {
  it('should link a player name to the player page', () => {
    render(
      <LeaderBoard
        title="AVG"
        rows={[row({ teamName: 'Hawks', teamId: 't1' })]}
        format="avg3"
        sortDir="desc"
        slug="test"
        season="2026"
      />,
    );
    expect(screen.getByRole('link', { name: 'Pat P.' }).getAttribute('href')).toBe('/l/test/player/p1');
  });

  it('should still link a team row to the team page', () => {
    render(
      <LeaderBoard
        title="Team AVG"
        rows={[row({ id: 't2', name: 'Owls', teamId: 't2' })]}
        format="avg3"
        sortDir="desc"
        slug="test"
        season="2026"
      />,
    );
    expect(screen.getByRole('link', { name: 'Owls' }).getAttribute('href')).toBe('/l/test/team/t2?season=2026');
  });
});

describe('Spotlights links', () => {
  it('should link the player of the week to the player page', () => {
    render(
      <Spotlights
        items={[{ type: 'player_of_week', subject_id: 'p1', subject_name: 'Pat P.', team_name: null, blurb: '' }]}
        slug="test"
        season="2026"
        teamIdByName={new Map()}
      />,
    );
    expect(screen.getByRole('link', { name: 'Pat P.' }).getAttribute('href')).toBe('/l/test/player/p1');
  });
});

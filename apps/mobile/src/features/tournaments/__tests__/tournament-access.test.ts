import { Feature, SubscriptionTier } from '@baseball/shared';
import type { TeamMembership, TeamRole } from '../../teams/team-memberships';
import { canCreateTournamentTeam, canStartTournament, enterableTeams, tournamentsForTeams } from '../tournament-access';

const seat = (teamId: string, role: TeamRole, over: Partial<TeamMembership> = {}) => ({
  teamId,
  role,
  isCoach: ['head_coach', 'assistant_coach', 'athletic_director'].includes(role),
  isTournamentTeam: false,
  tier: SubscriptionTier.STARTER as SubscriptionTier | null,
  features: [Feature.TOURNAMENTS],
  ...over,
});
const free = { features: [] };

it('tournamentsForTeams should keep only tournaments whose team has them', () => {
  const tournaments = [{ id: 'a', teamIds: ['paid'] }, { id: 'b', teamIds: ['free'] }, { id: 'c', teamIds: ['left'] }];
  const memberships = [seat('free', 'head_coach', free), seat('paid', 'parent')];
  expect(tournamentsForTeams(tournaments, memberships).map((t) => t.id)).toEqual(['a']);
});

it('enterableTeams should leave out teams without tournaments', () => {
  const memberships = [seat('free', 'head_coach', free), seat('paid', 'head_coach')];
  expect(enterableTeams([{ id: 'free' }, { id: 'paid' }], memberships)).toEqual([{ id: 'paid' }]);
});

it('canCreateTournamentTeam should need a coaching role on a team that is more than a tournament team', () => {
  expect(canCreateTournamentTeam([seat('t', 'assistant_coach')])).toBe(true);
  expect(canCreateTournamentTeam([seat('t', 'scorekeeper')])).toBe(false);
  expect(canCreateTournamentTeam([seat('t', 'head_coach', free)])).toBe(false);
  expect(canCreateTournamentTeam([seat('t', 'head_coach', { isTournamentTeam: true })])).toBe(false);
});

it('canCreateTournamentTeam should count a tournament team only on a plan above the Starter its tournament gives', () => {
  const tournamentTeam = (tier: SubscriptionTier | null) => [seat('t', 'head_coach', { isTournamentTeam: true, tier })];
  expect(canCreateTournamentTeam(tournamentTeam(SubscriptionTier.PRO))).toBe(true);
  expect(canCreateTournamentTeam(tournamentTeam(SubscriptionTier.ALL_STAR))).toBe(true);
  expect(canCreateTournamentTeam(tournamentTeam(SubscriptionTier.STARTER))).toBe(false);
  expect(canCreateTournamentTeam(tournamentTeam(null))).toBe(false);
  // An ordinary team counts whatever its tier.
  expect(canCreateTournamentTeam([seat('t', 'head_coach', { tier: null })])).toBe(true);
});

it('canCreateTournamentTeam should follow whose plan a tournament team is on when the web says', () => {
  const starterFrom = (planSource: string | null) => [
    seat('t', 'assistant_coach', { isTournamentTeam: true, tier: SubscriptionTier.STARTER, planSource }),
  ];
  expect(canCreateTournamentTeam(starterFrom('tournament'))).toBe(false);
  for (const source of ['team', 'league', 'organization']) {
    expect(canCreateTournamentTeam(starterFrom(source))).toBe(true);
    expect(canStartTournament(starterFrom(source))).toBe(true);
  }
});

it('canStartTournament should also let a head coach enter their tournament team again', () => {
  expect(canStartTournament([seat('t', 'assistant_coach')])).toBe(true);
  expect(canStartTournament([seat('t', 'head_coach', { isTournamentTeam: true })])).toBe(true);
  expect(canStartTournament([seat('t', 'assistant_coach', { isTournamentTeam: true })])).toBe(false);
  expect(canStartTournament([seat('t', 'head_coach', free), seat('p', 'player')])).toBe(false);
});

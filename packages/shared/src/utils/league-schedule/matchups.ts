import type { ScheduleSettings } from '../../validation/league-schedule';
import { createSeededRandom, shuffled } from './random';
import type { BookedGame } from './types';

export type ScheduleTeam = { id: string; divisionId: string | null };
/** `meeting` is the pair's meeting number, 1..n. */
export type Matchup = { teamA: string; teamB: string; sameDivision: boolean; meeting: number };

function inSameDivision(a: ScheduleTeam, b: ScheduleTeam): boolean {
  return a.divisionId !== null && b.divisionId !== null && a.divisionId === b.divisionId;
}

export function requiredMeetings(a: ScheduleTeam, b: ScheduleTeam, matchups: ScheduleSettings['matchups']): number {
  if (matchups.mode === 'balanced') return matchups.gamesPerOpponent;
  return inSameDivision(a, b) ? matchups.sameDivision : matchups.otherDivision;
}

function pairKey(teamIdA: string, teamIdB: string): string {
  return teamIdA < teamIdB ? `${teamIdA}|${teamIdB}` : `${teamIdB}|${teamIdA}`;
}

function countBookedMeetings(teams: ScheduleTeam[], booked: BookedGame[]): Map<string, number> {
  const teamIds = new Set(teams.map((team) => team.id));
  const counts = new Map<string, number>();
  for (const game of booked) {
    if (!game.countsTowardMatchups) continue;
    if (!teamIds.has(game.homeTeamId) || !teamIds.has(game.awayTeamId)) continue;
    const key = pairKey(game.homeTeamId, game.awayTeamId);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/** Circle method: every pair once; a null entry is the bye, and pairs with it are dropped. */
function circleRounds(teams: ScheduleTeam[]): [ScheduleTeam, ScheduleTeam][][] {
  const slots: (ScheduleTeam | null)[] = teams.length % 2 === 0 ? [...teams] : [...teams, null];
  const rounds: [ScheduleTeam, ScheduleTeam][][] = [];
  for (let roundIndex = 0; roundIndex < slots.length - 1; roundIndex += 1) {
    const round: [ScheduleTeam, ScheduleTeam][] = [];
    for (let position = 0; position < slots.length / 2; position += 1) {
      const first = slots[position];
      const second = slots[slots.length - 1 - position];
      if (first && second) round.push([first, second]);
    }
    rounds.push(round);
    const last = slots.pop() as ScheduleTeam | null;
    slots.splice(1, 0, last);
  }
  return rounds;
}

/** Rounds in play order: each round is a set of matchups in which no team appears twice. Already-scheduled meetings are removed. */
export function buildMatchupRounds(
  teams: ScheduleTeam[],
  matchups: ScheduleSettings['matchups'],
  booked: BookedGame[],
  seed: number,
): Matchup[][] {
  if (teams.length < 2) return [];
  const bookedCounts = countBookedMeetings(teams, booked);
  const baseRounds = circleRounds(shuffled(teams, createSeededRandom(seed)));
  const maxMeetings = Math.max(
    0,
    ...baseRounds.flatMap((round) => round.map(([a, b]) => requiredMeetings(a, b, matchups))),
  );

  const rounds: Matchup[][] = [];
  for (let meeting = 1; meeting <= maxMeetings; meeting += 1) {
    for (const baseRound of baseRounds) {
      const round: Matchup[] = [];
      for (const [a, b] of baseRound) {
        const alreadyBooked = bookedCounts.get(pairKey(a.id, b.id)) ?? 0;
        if (meeting > requiredMeetings(a, b, matchups) || meeting <= alreadyBooked) continue;
        round.push({ teamA: a.id, teamB: b.id, sameDivision: inSameDivision(a, b), meeting });
      }
      if (round.length > 0) rounds.push(round);
    }
  }
  return rounds;
}

import { createSeededRandom } from './random';
import type { BookedGame } from './types';

/** A placed game before its home team is chosen. */
export type UnsidedGame = { teamA: string; teamB: string; startsAt: string; fieldId: string };
export type Sides = { homeTeamId: string; awayTeamId: string };

function pairKey(teamA: string, teamB: string): string {
  return teamA < teamB ? `${teamA}|${teamB}` : `${teamB}|${teamA}`;
}

/**
 * Chooses home teams in play order: a repeat meeting flips the pair's previous
 * home team; a first meeting goes to the team with fewer home games so far,
 * ties seeded. Booked meetings keep their sides and anchor the pair where they
 * fall in time: a later meeting flips the latest earlier one, booked or not, and
 * meetings before the pair's first booked one alternate back from it. A repair
 * pass then flips whole pairs (keeping each pair's alternation) until every
 * team's home and away are within one where possible; pairs with a booked
 * meeting cannot flip whole, so for them single placed meetings flip where that
 * brings a team back within one. Even home and away come before alternation.
 */
export function assignHomeTeams(
  games: UnsidedGame[],
  booked: BookedGame[],
  teamIds: string[],
  seed: number,
): Sides[] {
  const teamSet = new Set(teamIds);
  const balance = new Map(teamIds.map((id) => [id, 0]));
  const homeCount = new Map(teamIds.map((id) => [id, 0]));
  const lastHome = new Map<string, Meeting>();
  const bookedByPair = new Map<string, Meeting[]>();

  const countedBooked = booked
    .filter(
      (game) =>
        game.countsTowardMatchups && teamSet.has(game.homeTeamId) && teamSet.has(game.awayTeamId),
    )
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  for (const game of countedBooked) {
    const key = pairKey(game.homeTeamId, game.awayTeamId);
    const meetings = bookedByPair.get(key);
    const meeting = { home: game.homeTeamId, startsAt: game.startsAt };
    if (meetings) meetings.push(meeting);
    else bookedByPair.set(key, [meeting]);
    homeCount.set(game.homeTeamId, (homeCount.get(game.homeTeamId) ?? 0) + 1);
    balance.set(game.homeTeamId, (balance.get(game.homeTeamId) ?? 0) + 1);
    balance.set(game.awayTeamId, (balance.get(game.awayTeamId) ?? 0) - 1);
  }

  const random = createSeededRandom(seed + 1);
  const sides: Sides[] = games.map(() => ({ homeTeamId: '', awayTeamId: '' }));
  const order = games
    .map((_, index) => index)
    .sort(
      (a, b) =>
        games[a].startsAt.localeCompare(games[b].startsAt) ||
        games[a].fieldId.localeCompare(games[b].fieldId),
    );
  const gamesByPair = new Map<string, number[]>();
  const beforeBooked = sidesBeforeFirstBooked(games, order, bookedByPair);

  for (const index of order) {
    const { teamA, teamB, startsAt } = games[index];
    const key = pairKey(teamA, teamB);
    const previousHome = latestHomeBefore(lastHome.get(key), bookedByPair.get(key), startsAt);
    let home: string;
    const anchoredHome = beforeBooked.get(index);
    if (anchoredHome !== undefined) {
      home = anchoredHome;
    } else if (previousHome !== undefined) {
      home = previousHome === teamA ? teamB : teamA;
    } else {
      const homesA = homeCount.get(teamA) ?? 0;
      const homesB = homeCount.get(teamB) ?? 0;
      if (homesA !== homesB) home = homesA < homesB ? teamA : teamB;
      else home = random() < 0.5 ? teamA : teamB;
    }
    const away = home === teamA ? teamB : teamA;
    sides[index] = { homeTeamId: home, awayTeamId: away };
    lastHome.set(key, { home, startsAt });
    homeCount.set(home, (homeCount.get(home) ?? 0) + 1);
    balance.set(home, (balance.get(home) ?? 0) + 1);
    balance.set(away, (balance.get(away) ?? 0) - 1);
    const pairGames = gamesByPair.get(key);
    if (pairGames) pairGames.push(index);
    else gamesByPair.set(key, [index]);
  }

  // Only pairs with no booked meeting and an odd number of placed games change a team's balance when flipped.
  const flippable = [...gamesByPair].filter(
    ([key, indexes]) => !bookedByPair.has(key) && indexes.length % 2 === 1,
  );
  repairBalance(sides, flippable, balance, teamIds);
  const anchored = [...gamesByPair]
    .filter(([key]) => bookedByPair.has(key))
    .flatMap(([, indexes]) => indexes)
    .sort((a, b) => order.indexOf(a) - order.indexOf(b));
  balanceAnchoredMeetings(sides, anchored, balance);
  return sides;
}

/** How far a team is past one game either side of even. */
function excess(value: number): number {
  return Math.max(0, Math.abs(value) - 1);
}

/**
 * Flips single placed meetings of pairs with a booked meeting (booked sides
 * stay) while a flip brings its two teams closer to within one; each flip
 * lowers the total excess, so it ends.
 */
function balanceAnchoredMeetings(
  sides: Sides[],
  indexes: number[],
  balance: Map<string, number>,
): void {
  let flipped = true;
  while (flipped) {
    flipped = false;
    for (const index of indexes) {
      const { homeTeamId, awayTeamId } = sides[index];
      const home = balance.get(homeTeamId) ?? 0;
      const away = balance.get(awayTeamId) ?? 0;
      if (excess(home - 2) + excess(away + 2) < excess(home) + excess(away)) {
        flipPair(sides, [index], balance);
        flipped = true;
      }
    }
  }
}

type Meeting = { home: string; startsAt: string };

/** The home team of the pair's latest meeting before `startsAt`, booked or placed. */
function latestHomeBefore(
  lastPlaced: Meeting | undefined,
  booked: Meeting[] | undefined,
  startsAt: string,
): string | undefined {
  let latest = lastPlaced;
  for (const meeting of booked ?? []) {
    if (meeting.startsAt >= startsAt) break;
    if (!latest || meeting.startsAt > latest.startsAt) latest = meeting;
  }
  return latest?.home;
}

/**
 * Home teams for placed meetings that come before their pair's first booked
 * meeting: alternating back from it, so the booked side keeps the pair in turn.
 * `bookedByPair` lists are in play order.
 */
function sidesBeforeFirstBooked(
  games: UnsidedGame[],
  order: number[],
  bookedByPair: Map<string, Meeting[]>,
): Map<number, string> {
  const anchored = new Map<number, string>();
  const nextHome = new Map<string, string>();
  for (let position = order.length - 1; position >= 0; position -= 1) {
    const index = order[position];
    const { teamA, teamB, startsAt } = games[index];
    const key = pairKey(teamA, teamB);
    const first = bookedByPair.get(key)?.[0];
    if (!first || startsAt >= first.startsAt) continue;
    const later = nextHome.get(key) ?? first.home;
    const home = later === teamA ? teamB : teamA;
    anchored.set(index, home);
    nextHome.set(key, home);
  }
  return anchored;
}

/** Net home games a team has within a pair: +1, 0 or -1. */
function netHome(sides: Sides[], indexes: number[], team: string): number {
  return indexes.reduce((sum, index) => sum + (sides[index].homeTeamId === team ? 1 : -1), 0);
}

function flipPair(sides: Sides[], indexes: number[], balance: Map<string, number>) {
  for (const index of indexes) {
    const { homeTeamId, awayTeamId } = sides[index];
    sides[index] = { homeTeamId: awayTeamId, awayTeamId: homeTeamId };
    balance.set(homeTeamId, (balance.get(homeTeamId) ?? 0) - 2);
    balance.set(awayTeamId, (balance.get(awayTeamId) ?? 0) + 2);
  }
}

/**
 * Moves surplus home games along a path of pair flips from a team at +2 or
 * more to one at -1 or less (and the mirror for deficits); the intermediate
 * teams' balances are unchanged. Each flip lowers the total excess, so it ends.
 */
function repairBalance(
  sides: Sides[],
  flippable: [string, number[]][],
  balance: Map<string, number>,
  teamIds: string[],
) {
  const pairsByTeam = new Map<string, { other: string; indexes: number[] }[]>();
  for (const [, indexes] of flippable) {
    const { homeTeamId, awayTeamId } = sides[indexes[0]];
    pairsByTeam.set(homeTeamId, [
      ...(pairsByTeam.get(homeTeamId) ?? []),
      { other: awayTeamId, indexes },
    ]);
    pairsByTeam.set(awayTeamId, [
      ...(pairsByTeam.get(awayTeamId) ?? []),
      { other: homeTeamId, indexes },
    ]);
  }

  const sortedTeams = [...teamIds].sort();
  for (let guard = 0; guard < sides.length + teamIds.length; guard += 1) {
    let repaired = false;
    for (const source of sortedTeams) {
      const sourceBalance = balance.get(source) ?? 0;
      if (Math.abs(sourceBalance) < 2) continue;
      const direction = sourceBalance > 0 ? 1 : -1;
      const path = findPath(source, direction, sides, pairsByTeam, balance);
      if (!path) continue;
      for (const indexes of path) flipPair(sides, indexes, balance);
      repaired = true;
      break;
    }
    if (!repaired) return;
  }
}

function findPath(
  source: string,
  direction: number,
  sides: Sides[],
  pairsByTeam: Map<string, { other: string; indexes: number[] }[]>,
  balance: Map<string, number>,
): number[][] | null {
  const cameFrom = new Map<string, { team: string; indexes: number[] }>();
  const queue = [source];
  const seen = new Set([source]);
  while (queue.length > 0) {
    const team = queue.shift() as string;
    for (const { other, indexes } of pairsByTeam.get(team) ?? []) {
      if (seen.has(other) || netHome(sides, indexes, team) !== direction) continue;
      seen.add(other);
      cameFrom.set(other, { team, indexes });
      if ((balance.get(other) ?? 0) * direction <= -1) {
        const path: number[][] = [];
        for (
          let step = other;
          step !== source;
          step = (cameFrom.get(step) as { team: string }).team
        ) {
          path.push((cameFrom.get(step) as { indexes: number[] }).indexes);
        }
        return path;
      }
      queue.push(other);
    }
  }
  return null;
}

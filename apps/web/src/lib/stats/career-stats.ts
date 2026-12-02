import {
  deriveBattingStats,
  derivePitchingStats,
  filterResetAndReverted,
} from '@baseball/shared';
import type { BattingLineupContext, BattingStats, GameEvent, PitchingStats } from '@baseball/shared';
import type { CareerEventRow } from '@baseball/database';

export type CareerLine = { batting: BattingStats | null; pitching: PitchingStats | null };

export type CareerSeasonLine = CareerLine & {
  key: string;
  seasonName: string;
  teamName: string;
  latestGameDate: string | null;
};

const CANONICAL_ID = '00000000-0000-0000-0000-000000000001';

/** One entry per game in the rows, for the lineup context's home/away inference. */
export function careerStatsGames(rows: CareerEventRow[]) {
  const games = new Map<string, { id: string; location_type: string; neutral_home_team: string | null }>();
  for (const r of rows) {
    if (games.has(r.gameId)) continue;
    games.set(r.gameId, {
      id: r.gameId,
      location_type: r.locationType ?? '',
      neutral_home_team: r.neutralHomeTeam,
    });
  }
  return [...games.values()];
}

/** Replace every one of the user's player ids, at any depth, with CANONICAL_ID. */
function remapIds(value: unknown, playerIds: ReadonlySet<string>): unknown {
  if (typeof value === 'string') return playerIds.has(value) ? CANONICAL_ID : value;
  if (Array.isArray(value)) return value.map((v) => remapIds(v, playerIds));
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, remapIds(v, playerIds)]),
    );
  }
  return value;
}

function remapEvents(
  events: Record<string, unknown>[],
  playerIds: ReadonlySet<string>,
): Record<string, unknown>[] {
  return events.map((e) => ({ ...e, payload: remapIds(e.payload, playerIds) }));
}

function remapLineups(
  lineupsByGameId: Map<string, BattingLineupContext>,
  playerIds: ReadonlySet<string>,
): Map<string, BattingLineupContext> {
  const remap = (id: string) => (playerIds.has(id) ? CANONICAL_ID : id);
  const remapped = new Map<string, BattingLineupContext>();
  for (const [gameId, context] of lineupsByGameId) {
    remapped.set(gameId, {
      ...context,
      ourLineup: context.ourLineup.map((slot) => ({ ...slot, playerId: remap(slot.playerId) })),
      ...(context.excludedPlayerIds
        ? { excludedPlayerIds: new Set([...context.excludedPlayerIds].map(remap)) }
        : {}),
    });
  }
  return remapped;
}

function runDerivations(
  events: Record<string, unknown>[],
  lineupsByGameId: Map<string, BattingLineupContext>,
  firstName: string,
  lastName: string,
): CareerLine {
  const list = [{ id: CANONICAL_ID, firstName, lastName }];
  const gameEvents = events as unknown as GameEvent[];
  const batting = deriveBattingStats(gameEvents, list, lineupsByGameId).get(CANONICAL_ID) ?? null;
  const pitching = derivePitchingStats(gameEvents, list).get(CANONICAL_ID) ?? null;

  return {
    batting: batting && batting.plateAppearances > 0 ? batting : null,
    pitching: pitching && (pitching.totalPAs > 0 || pitching.inningsPitchedOuts > 0) ? pitching : null,
  };
}

/**
 * Career totals and per season-and-team lines for one user from
 * `getCareerEventsForUser` rows. Every one of the user's player ids is
 * remapped to a single canonical id in event payloads (batterId, pitcherId,
 * runnerId, …) and in the lineup context, so the shared derivations run once
 * and a player who changed teams gets one combined line.
 */
export function computeCareerStats(
  allRows: CareerEventRow[],
  rawLineupsByGameId: Map<string, BattingLineupContext>,
  playerIds: ReadonlySet<string>,
  firstName: string,
  lastName: string,
): { career: CareerLine; seasons: CareerSeasonLine[] } {
  const lineupsByGameId = remapLineups(rawLineupsByGameId, playerIds);
  // Drop events undone by a game reset or a reverted pitch before any replay.
  // The filter returns the same event objects, in replay order.
  const rowByEvent = new Map(allRows.map((r) => [r.event, r]));
  const rows = filterResetAndReverted(allRows.map((r) => r.event)).map((e) => rowByEvent.get(e)!);

  const remappedAll = remapEvents(
    rows.map((r) => r.event),
    playerIds,
  );
  const career = runDerivations(remappedAll, lineupsByGameId, firstName, lastName);

  const groupMap = new Map<
    string,
    {
      key: string;
      seasonName: string;
      teamName: string;
      events: Record<string, unknown>[];
      latestGameDate: string | null;
    }
  >();
  for (const r of rows) {
    const key = `${r.seasonId ?? 'none'}::${r.teamId ?? 'none'}`;
    const existing = groupMap.get(key);
    if (!existing) {
      groupMap.set(key, {
        key,
        seasonName: r.seasonName ?? 'Unlabeled season',
        teamName: r.teamName ?? 'Unknown team',
        events: [r.event],
        latestGameDate: r.gameDate,
      });
    } else {
      existing.events.push(r.event);
      if (r.gameDate && (!existing.latestGameDate || r.gameDate > existing.latestGameDate)) {
        existing.latestGameDate = r.gameDate;
      }
    }
  }

  const seasons = [...groupMap.values()]
    .map(({ events, ...group }): CareerSeasonLine => {
      const remapped = remapEvents(events, playerIds);
      return { ...group, ...runDerivations(remapped, lineupsByGameId, firstName, lastName) };
    })
    .filter((g) => g.batting || g.pitching)
    .sort((a, b) => {
      // Most recent season first. Groups without a known date sort last.
      if (!a.latestGameDate && !b.latestGameDate) return 0;
      if (!a.latestGameDate) return 1;
      if (!b.latestGameDate) return -1;
      return b.latestGameDate.localeCompare(a.latestGameDate);
    });

  return { career, seasons };
}

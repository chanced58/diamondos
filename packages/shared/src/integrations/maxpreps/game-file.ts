import type { BattingStats } from '../../types/batting';
import type { FieldingStats } from '../../types/fielding';
import type { PitchingStats } from '../../types/pitching';
import { OUTS_PER_INNING } from '../../constants/baseball';

/**
 * One game's stats as the file MaxPreps imports ("Stat Import Partners -
 * Export Field Specifications", maxpreps.com/utility/stat_import/field_specs.aspx,
 * read 2026-12-20): plain text, fields separated by `|`, an optional 32
 * character Stat Supplier ID on the first line, then the field names with
 * `Jersey` first, then a line per athlete. MaxPreps matches athletes on
 * jersey number alone, and a coach imports one game at a time.
 */

/** Another stats vendor reports (October 2025) that MaxPreps accepts no other name. */
export const MAXPREPS_FILE_NAME = 'import.txt';

/** Every baseball field MaxPreps lists, spelled as it must be. The export writes the ones InningLink records. */
export const MAXPREPS_BASEBALL_FIELDS = [
  'Jersey',
  'AtBats', 'Runs', 'Singles', 'Doubles', 'Triples', 'HomeRuns', 'Hits', 'RunsBattedIn', 'SacrificeFly', 'SacrificeBunt',
  'BaseOnBalls', 'StruckOut', 'HitByPitch', 'ReachedOnError', 'FieldersChoice', 'LeftOnBase', 'GrandSlams',
  'StolenBase', 'StolenBaseAttempts',
  'PutOuts', 'Assists', 'Errors', 'DoublePlays', 'TriplePlays',
  'StolenBaseAttemptsCatcher', 'CaughtStealing', 'PassedBalls',
  'Start', 'Win', 'Loss', 'Save', 'Appearances', 'CompleteGame', 'ShutOut', 'NoHitter', 'PerfectGame',
  'InningsPitched', 'PartialInningPitched', 'BattersFaced', 'RunsAgainst', 'EarnedRuns', 'HitsAgainst', 'DoublesAgainst',
  'TriplesAgainst', 'HomeRunsAgainst', 'SacrificeFlyPitcher', 'SacrificeBuntPitcher', 'BaseOnBallsAgainst',
  'BattersStruckOut', 'HitBatter', 'Balks', 'WildPitches', 'NumberOfPitches', 'PickOffs', 'StolenBasesPitcher',
] as const;

export type MaxPrepsField = (typeof MAXPREPS_BASEBALL_FIELDS)[number];

/** One player's game. A part the player has no line for is left out and written blank. */
export interface MaxPrepsPlayerLine {
  playerId: string;
  name: string;
  jerseyNumber: number | null;
  batting?: BattingStats;
  steals?: { stolen: number; caught: number };
  fielding?: Pick<FieldingStats, 'putouts' | 'assists' | 'errors'>;
  pitching?: PitchingStats;
  /** Absent when no pitches were recorded for this pitcher. */
  pitchCount?: number;
  battersFaced?: number;
}

/** A player and the number he wears on the team today. */
export interface MaxPrepsNumberWorn {
  playerId: string;
  name: string;
  jerseyNumber: number;
}

export interface MaxPrepsGameFile {
  /** The file's content; empty when no player could be written. */
  text: string;
  playerCount: number;
  /** Players left out because MaxPreps can't match them without a number. */
  missingJersey: string[];
  /** Players left out because someone else wears their number now: MaxPreps would give him their stats. */
  reassignedJerseys: Array<{ jerseyNumber: number; name: string; wornBy: string }>;
  /** Numbers worn by more than one player in the game: MaxPreps would credit one player with both lines. */
  sharedJerseys: Array<{ jerseyNumber: number; names: string[] }>;
}

type FieldValue = (line: MaxPrepsPlayerLine) => number | undefined;

const COLUMNS: ReadonlyArray<readonly [MaxPrepsField, FieldValue]> = [
  ['AtBats', ({ batting }) => batting?.atBats],
  ['Runs', ({ batting }) => batting?.runs],
  ['Singles', ({ batting: b }) => b && b.hits - b.doubles - b.triples - b.homeRuns],
  ['Doubles', ({ batting }) => batting?.doubles],
  ['Triples', ({ batting }) => batting?.triples],
  ['HomeRuns', ({ batting }) => batting?.homeRuns],
  ['Hits', ({ batting }) => batting?.hits],
  ['RunsBattedIn', ({ batting }) => batting?.rbi],
  ['SacrificeFly', ({ batting }) => batting?.sacrificeFlies],
  ['SacrificeBunt', ({ batting }) => batting?.sacrificeHits],
  ['BaseOnBalls', ({ batting }) => batting?.walks],
  ['StruckOut', ({ batting }) => batting?.strikeouts],
  ['HitByPitch', ({ batting }) => batting?.hitByPitch],
  ['StolenBase', ({ steals }) => steals?.stolen],
  ['StolenBaseAttempts', ({ steals }) => steals && steals.stolen + steals.caught],
  ['PutOuts', ({ fielding }) => fielding?.putouts],
  ['Assists', ({ fielding }) => fielding?.assists],
  ['Errors', ({ fielding }) => fielding?.errors],
  ['Appearances', ({ pitching }) => pitching && 1],
  ['InningsPitched', ({ pitching }) => pitching && Math.floor(pitching.inningsPitchedOuts / OUTS_PER_INNING)],
  ['PartialInningPitched', ({ pitching }) => pitching && pitching.inningsPitchedOuts % OUTS_PER_INNING],
  ['BattersFaced', ({ battersFaced }) => battersFaced],
  ['RunsAgainst', ({ pitching }) => pitching?.runsAllowed],
  ['EarnedRuns', ({ pitching }) => pitching?.earnedRunsAllowed],
  ['HitsAgainst', ({ pitching }) => pitching?.hitsAllowed],
  ['BaseOnBallsAgainst', ({ pitching }) => pitching?.walksAllowed],
  ['BattersStruckOut', ({ pitching }) => pitching?.strikeouts],
  ['HitBatter', ({ pitching }) => pitching?.hitBatters],
  ['WildPitches', ({ pitching }) => pitching?.wildPitches],
  ['NumberOfPitches', ({ pitchCount }) => pitchCount],
];

type NumberedLine = MaxPrepsPlayerLine & { jerseyNumber: number };

function findSharedJerseys(lines: readonly NumberedLine[]): MaxPrepsGameFile['sharedJerseys'] {
  const namesByNumber = new Map<number, string[]>();
  for (const { jerseyNumber, name } of lines) {
    namesByNumber.set(jerseyNumber, [...(namesByNumber.get(jerseyNumber) ?? []), name]);
  }
  return Array.from(namesByNumber, ([jerseyNumber, names]) => ({ jerseyNumber, names })).filter(({ names }) => names.length > 1);
}

/** The players whose number belongs to someone else today, by player id. A player who wears it himself isn't one. */
function findReassigned(
  lines: readonly NumberedLine[],
  numbersWornNow: readonly MaxPrepsNumberWorn[],
): Map<string, MaxPrepsGameFile['reassignedJerseys'][number]> {
  const wearers = new Map(numbersWornNow.map((worn) => [worn.jerseyNumber, worn]));
  const wearsHisOwn = new Set(numbersWornNow.map((worn) => `${worn.playerId}#${worn.jerseyNumber}`));
  const reassigned = new Map<string, MaxPrepsGameFile['reassignedJerseys'][number]>();
  for (const { playerId, name, jerseyNumber } of lines) {
    const wearer = wearers.get(jerseyNumber);
    if (!wearer || wearsHisOwn.has(`${playerId}#${jerseyNumber}`)) continue;
    reassigned.set(playerId, { jerseyNumber, name, wornBy: wearer.name });
  }
  return reassigned;
}

/**
 * Builds the import file for one team's players in one game. A field nobody
 * has a value for is not declared, so importing never overwrites it on
 * MaxPreps, and a value a player lacks is left blank: MaxPreps asks for a zero
 * only when the stat really is zero.
 */
export function buildMaxPrepsGameFile(
  players: readonly MaxPrepsPlayerLine[],
  options: { supplierId?: string; numbersWornNow?: readonly MaxPrepsNumberWorn[] } = {},
): MaxPrepsGameFile {
  const withNumber = players
    .filter((line): line is NumberedLine => line.jerseyNumber !== null)
    .sort((a, b) => a.jerseyNumber - b.jerseyNumber);
  const reassigned = findReassigned(withNumber, options.numbersWornNow ?? []);
  const numbered = withNumber.filter((line) => !reassigned.has(line.playerId));
  const missingJersey = players.filter((line) => line.jerseyNumber === null).map((line) => line.name);
  const report = {
    playerCount: numbered.length,
    missingJersey,
    reassignedJerseys: [...reassigned.values()],
    sharedJerseys: findSharedJerseys(numbered),
  };
  if (numbered.length === 0) return { text: '', ...report };

  const columns = COLUMNS.filter(([, valueOf]) => numbered.some((line) => valueOf(line) !== undefined));
  const rows = numbered.map((line) => [line.jerseyNumber, ...columns.map(([, valueOf]) => valueOf(line) ?? '')].join('|'));
  const header = ['Jersey', ...columns.map(([field]) => field)].join('|');
  const supplierId = options.supplierId?.trim();

  return { text: [...(supplierId ? [supplierId] : []), header, ...rows].join('\r\n'), ...report };
}

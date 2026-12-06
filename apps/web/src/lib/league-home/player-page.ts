import { compareSeasonNames } from '@baseball/shared';
import type { SnapshotScope, SnapshotSource } from '../league-snapshot/aggregate';
import { formatStat, type StatFormat } from './format-stat';
import { seasonSource, type SeasonRow } from './season-view';
import { teamHref } from './team-href';

/** One `league_player_stat_snapshot` row of the player, as the page reads it. */
export interface PlayerLine {
  league_id: string;
  season: string;
  source: SnapshotSource;
  scope: SnapshotScope;
  player_id: string;
  team_id: string | null;
  opponent_team_id: string | null;
  team_name: string;
  first_name: string;
  last_name: string;
  public_opt_out: boolean;
  stats: unknown;
  plate_appearances: number;
  innings_pitched_outs: number;
}

/** A league the player has lines in. */
export interface PlayerPageLeague {
  id: string;
  slug: string;
  name: string;
  /** Innings ERA is per (`statInnings`). */
  statInnings: number;
  /** The league's snapshot seasons (`league_snapshot_seasons`). */
  seasons: SeasonRow[];
}

export interface CardColumn {
  key: string;
  label: string;
}

export interface CardRow {
  /** `season`: one team's line; `total`: a season with two or more teams; `career`: every season shown. */
  kind: 'season' | 'total' | 'career';
  season: string | null;
  league: { name: string; href: string } | null;
  team: { name: string; href: string | null } | null;
  /** Display values by column key ('—' when not recorded). */
  cells: Record<string, string>;
}

export interface CardTable {
  columns: CardColumn[];
  rows: CardRow[];
}

export interface PlayerCard {
  batting: CardTable | null;
  pitching: CardTable | null;
  eraFootnote: string | null;
  showLeagueColumn: boolean;
}

const DASH = '—';
const collator = new Intl.Collator('en');

type Stats = Record<string, unknown>;
type Kind = 'batting' | 'pitching';

interface ColumnDef {
  key: string;
  label: string;
  format: StatFormat;
  /** A count read from the line (summed for the career), or a stored rate. */
  read: (line: PlayerLine) => number | undefined;
  rate?: boolean;
  /** Shown only when some row records it. */
  optional?: boolean;
}

function statOf(line: PlayerLine, key: string): number | undefined {
  const value = ((line.stats ?? {}) as Stats)[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function counted(key: string, label: string, statKey: string, optional = false): ColumnDef {
  return { key, label, format: 'int', read: (line) => statOf(line, statKey), optional };
}

const rate = (key: string, label: string, statKey: string, format: StatFormat): ColumnDef => ({
  key,
  label,
  format,
  read: (line) => statOf(line, statKey),
  rate: true,
});

const BATTING_COLUMNS: ColumnDef[] = [
  counted('g', 'G', 'battingGames'),
  { key: 'pa', label: 'PA', format: 'int', read: (line) => line.plate_appearances },
  counted('ab', 'AB', 'atBats'),
  counted('r', 'R', 'runs'),
  counted('h', 'H', 'hits'),
  counted('2b', '2B', 'doubles'),
  counted('3b', '3B', 'triples'),
  counted('hr', 'HR', 'homeRuns'),
  counted('rbi', 'RBI', 'rbi'),
  counted('bb', 'BB', 'walks'),
  counted('so', 'SO', 'strikeoutsB'),
  counted('sb', 'SB', 'stolenBases', true),
  rate('avg', 'AVG', 'avg', 'avg3'),
  rate('obp', 'OBP', 'obp', 'avg3'),
  rate('slg', 'SLG', 'slg', 'avg3'),
  rate('ops', 'OPS', 'ops', 'avg3'),
];

const PITCHING_COLUMNS: ColumnDef[] = [
  counted('g', 'G', 'pitchingGames'),
  counted('gs', 'GS', 'gamesStarted', true),
  counted('w', 'W', 'wins', true),
  counted('l', 'L', 'losses', true),
  counted('sv', 'SV', 'saves', true),
  { key: 'ip', label: 'IP', format: 'ip', read: (line) => line.innings_pitched_outs },
  counted('h', 'H', 'hitsAllowed'),
  counted('r', 'R', 'runsAllowed'),
  counted('er', 'ER', 'earnedRunsAllowed'),
  counted('bb', 'BB', 'walksAllowed'),
  counted('so', 'SO', 'strikeoutsP'),
  counted('hr', 'HR', 'homeRunsAllowed', true),
  rate('era', 'ERA', 'era', 'ratio2'),
  rate('whip', 'WHIP', 'whip', 'ratio2'),
];

/** The player's lines each league's pages show: per season, only the source that league reads for it. */
export function shownLines(lines: PlayerLine[], leagues: Map<string, PlayerPageLeague>): PlayerLine[] {
  return lines.filter((line) => {
    const league = leagues.get(line.league_id);
    if (!league) return false;
    const row = league.seasons.find((s) => s.season === line.season);
    return line.source === seasonSource(row);
  });
}

interface SeasonGroup {
  league: PlayerPageLeague;
  season: string;
  teamLines: PlayerLine[];
  /** The whole-season line (two or more teams), else the single team line. */
  seasonLine: PlayerLine | undefined;
}

function groupBySeason(lines: PlayerLine[], leagues: Map<string, PlayerPageLeague>): SeasonGroup[] {
  const groups = new Map<string, SeasonGroup>();
  for (const line of lines) {
    const league = leagues.get(line.league_id);
    if (!league) continue;
    // Per record: two records linked to one account each have their own season line.
    const key = `${line.league_id}|${line.season}|${line.player_id}`;
    let group = groups.get(key);
    if (!group) {
      group = { league, season: line.season, teamLines: [], seasonLine: undefined };
      groups.set(key, group);
    }
    if (line.scope === 'team') group.teamLines.push(line);
    else group.seasonLine = line;
  }
  for (const group of groups.values()) {
    if (!group.seasonLine && group.teamLines.length === 1) group.seasonLine = group.teamLines[0];
    group.teamLines.sort((a, b) => collator.compare(a.team_name, b.team_name));
  }
  // Oldest first: `compareSeasonNames` is newest first.
  return [...groups.values()].sort(
    (a, b) => compareSeasonNames(b.season, a.season) || collator.compare(a.league.name, b.league.name),
  );
}

function display(value: number | undefined, format: StatFormat): string {
  return value === undefined || !Number.isFinite(value) ? DASH : formatStat(value, format);
}

function cellsFor(line: PlayerLine, columns: ColumnDef[]): Record<string, string> {
  return Object.fromEntries(columns.map((c) => [c.key, display(c.read(line), c.format)]));
}

/** A count summed over the lines, or undefined when any line lacks it. */
function sum(lines: PlayerLine[], read: (line: PlayerLine) => number | undefined): number | undefined {
  let total = 0;
  for (const line of lines) {
    const value = read(line);
    if (value === undefined) return undefined;
    total += value;
  }
  return total;
}

const ratio = (num: number | undefined, den: number | undefined) =>
  num === undefined || den === undefined || den <= 0 ? undefined : num / den;

function careerCells(kind: Kind, lines: PlayerLine[], columns: ColumnDef[], statInnings: number): Record<string, string> {
  const totals = new Map<string, number | undefined>();
  for (const c of columns) if (!c.rate) totals.set(c.key, sum(lines, c.read));
  const t = (key: string) => totals.get(key);
  const rates: Record<string, number | undefined> = {};
  if (kind === 'batting') {
    const [h, ab, bb, hbp, sf] = [t('h'), t('ab'), t('bb'), sum(lines, (l) => statOf(l, 'hitByPitch')), sum(lines, (l) => statOf(l, 'sacrificeFlies'))];
    const [d, tr, hr] = [t('2b'), t('3b'), t('hr')];
    rates.avg = ratio(h, ab);
    const obpParts = [h, bb, hbp, ab, sf];
    rates.obp = obpParts.some((v) => v === undefined)
      ? undefined
      : ratio(h! + bb! + hbp!, ab! + bb! + hbp! + sf!);
    rates.slg = [h, d, tr, hr].some((v) => v === undefined) ? undefined : ratio(h! + d! + 2 * tr! + 3 * hr!, ab);
    rates.ops = rates.obp === undefined || rates.slg === undefined ? undefined : rates.obp + rates.slg;
  } else {
    const outs = t('ip');
    const innings = outs === undefined ? undefined : outs / 3;
    const [er, h, bb] = [t('er'), t('h'), t('bb')];
    rates.era = er === undefined ? undefined : ratio(er * statInnings, innings);
    rates.whip = h === undefined || bb === undefined ? undefined : ratio(h + bb, innings);
  }
  return Object.fromEntries(
    columns.map((c) => [c.key, display(c.rate ? rates[c.key] : t(c.key), c.format)]),
  );
}

/**
 * Whether a line has batting (a plate appearance) or pitching. A pitcher can
 * appear and give up runs without recording an out, so an appearance counts
 * as pitching even with no innings.
 */
function hasData(kind: Kind, line: PlayerLine): boolean {
  if (kind === 'batting') return line.plate_appearances > 0;
  return line.innings_pitched_outs > 0 || (statOf(line, 'pitchingGames') ?? 0) > 0;
}

function buildTable(
  kind: Kind,
  groups: SeasonGroup[],
  pageLeague: PlayerPageLeague | undefined,
): CardTable | null {
  const shown = groups.filter((g) => g.seasonLine && hasData(kind, g.seasonLine));
  if (shown.length === 0) return null;
  const allColumns = kind === 'batting' ? BATTING_COLUMNS : PITCHING_COLUMNS;
  const visibleLines = shown.flatMap((g) => [...g.teamLines.filter((l) => hasData(kind, l)), g.seasonLine!]);
  const columns = allColumns.filter((c) => !c.optional || visibleLines.some((l) => c.read(l) !== undefined));

  const rows: CardRow[] = [];
  for (const group of shown) {
    const leagueCell = { name: group.league.name, href: `/l/${group.league.slug}` };
    const teamLines = group.teamLines.filter((l) => hasData(kind, l));
    const lines = teamLines.length > 0 ? teamLines : [group.seasonLine!];
    for (const line of lines) {
      rows.push({
        kind: 'season',
        season: group.season,
        league: leagueCell,
        team: {
          name: line.team_name,
          href: line.team_id ? teamHref(group.league.slug, line.team_id, group.season) : null,
        },
        cells: cellsFor(line, columns),
      });
    }
    if (lines.length >= 2) {
      rows.push({ kind: 'total', season: group.season, league: leagueCell, team: null, cells: cellsFor(group.seasonLine!, columns) });
    }
  }
  rows.push({
    kind: 'career',
    season: null,
    league: null,
    team: null,
    cells: careerCells(kind, shown.map((g) => g.seasonLine!), columns, pageLeague?.statInnings ?? 7),
  });
  return { columns: columns.map(({ key, label }) => ({ key, label })), rows };
}

/**
 * The back of the player's baseball card: batting and pitching tables, one row
 * per season and team (oldest first), a Total row for a season with two or
 * more teams and a Career row. Season rows show the stored rates, so they match
 * each league's pages; the career line recomputes rates from summed counts,
 * ERA per the page league's innings. Pure.
 */
export function buildPlayerCard(
  lines: PlayerLine[],
  leagues: Map<string, PlayerPageLeague>,
  pageLeagueId: string,
): PlayerCard {
  const groups = groupBySeason(lines, leagues);
  const pageLeague = leagues.get(pageLeagueId);
  const batting = buildTable('batting', groups, pageLeague);
  const pitching = buildTable('pitching', groups, pageLeague);

  const pitchingLeagues = new Set(
    groups.filter((g) => g.seasonLine && hasData('pitching', g.seasonLine)).map((g) => g.league.statInnings),
  );
  const statInnings = pageLeague?.statInnings ?? 7;
  const eraFootnote =
    pitching && (pitchingLeagues.size > 1 || (pitchingLeagues.size === 1 && !pitchingLeagues.has(statInnings)))
      ? `Career ERA is per ${statInnings} innings; season ERAs use each league's setting.`
      : null;

  return {
    batting,
    pitching,
    eraFootnote,
    showLeagueColumn: new Set(groups.map((g) => g.league.id)).size > 1,
  };
}

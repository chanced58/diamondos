/**
 * The public league History page's arithmetic (`/l/[slug]/history`): which
 * imported seasons there are, a season's regular-season standings counted from
 * its imported games, and the playoffs by round. Pure; `history-load.ts` reads
 * the rows.
 */

export interface HistorySide {
  /** The mapped team: its team id or opponent team id. */
  key: string;
  /** The team's current name, else the name the file had. */
  name: string;
  runs: number | null;
  hits: number | null;
  errors: number | null;
}

export interface HistoryGame {
  id: string;
  gameDate: string | null;
  gameTime: string | null;
  location: string | null;
  round: string | null;
  isPlayoff: boolean;
  isForfeit: boolean;
  outcome: 'home' | 'away' | 'tie';
  home: HistorySide;
  away: HistorySide;
}

export interface HistoryStandingRow {
  key: string;
  name: string;
  gamesPlayed: number;
  wins: number;
  losses: number;
  ties: number;
  pct: number;
  /** Null for the first row. */
  gamesBack: number | null;
  rf: number;
  ra: number;
  diff: number;
}

export interface HistorySeason {
  /** `?season=` value: `<year>-<label>`, or the year alone with no label. */
  key: string;
  year: number;
  /** What the picker shows: the label, else the year. */
  label: string;
}

const collator = new Intl.Collator('en');

/** The distinct imported seasons, newest year first, then by label. */
export function historySeasons(rows: { season_year: number; season_label: string | null }[]): HistorySeason[] {
  const byKey = new Map<string, HistorySeason>();
  for (const row of rows) {
    const label = row.season_label?.trim() || null;
    const key = label ? `${row.season_year}-${label}` : String(row.season_year);
    if (!byKey.has(key)) byKey.set(key, { key, year: row.season_year, label: label ?? String(row.season_year) });
  }
  return Array.from(byKey.values()).sort((a, b) => b.year - a.year || collator.compare(a.label, b.label));
}

/** The season `?season=` names, else the newest; null when there are none. */
export function pickHistorySeason(seasons: HistorySeason[], param?: string): HistorySeason | null {
  return seasons.find((s) => s.key === param) ?? seasons[0] ?? null;
}

/** By date, then time; a game without a date (or, on its date, without a time) comes after. */
export function sortGames(games: HistoryGame[]): HistoryGame[] {
  const nullsLast = (a: string | null, b: string | null) => {
    if (a === b) return 0;
    if (a === null) return 1;
    if (b === null) return -1;
    return a < b ? -1 : 1;
  };
  return [...games].sort((a, b) => nullsLast(a.gameDate, b.gameDate) || nullsLast(a.gameTime, b.gameTime));
}

interface Tally {
  key: string;
  name: string;
  wins: number;
  losses: number;
  ties: number;
  rf: number;
  ra: number;
}

function addSide(tallies: Map<string, Tally>, side: HistorySide, other: HistorySide, result: 'win' | 'loss' | 'tie') {
  let tally = tallies.get(side.key);
  if (!tally) {
    tally = { key: side.key, name: side.name, wins: 0, losses: 0, ties: 0, rf: 0, ra: 0 };
    tallies.set(side.key, tally);
  }
  if (result === 'win') tally.wins += 1;
  else if (result === 'loss') tally.losses += 1;
  else tally.ties += 1;
  // A forfeit or a result-only game counts in the record, not the runs.
  if (side.runs !== null && other.runs !== null) {
    tally.rf += side.runs;
    tally.ra += other.runs;
  }
}

/**
 * Regular-season standings: playoff games never count. PCT is wins over games
 * played (ties included), as the league standings compute it. Rows are ordered
 * by wins, then PCT, run differential and name. Games back from the team
 * furthest over .500 is ((its wins − wins) + (losses − its losses)) / 2.
 */
export function buildHistoryStandings(games: HistoryGame[]): HistoryStandingRow[] {
  const tallies = new Map<string, Tally>();
  for (const game of games) {
    if (game.isPlayoff) continue;
    const homeResult = game.outcome === 'tie' ? 'tie' : game.outcome === 'home' ? 'win' : 'loss';
    const awayResult = homeResult === 'tie' ? 'tie' : homeResult === 'win' ? 'loss' : 'win';
    addSide(tallies, game.home, game.away, homeResult);
    addSide(tallies, game.away, game.home, awayResult);
  }

  const rows = Array.from(tallies.values()).map((t) => {
    const gamesPlayed = t.wins + t.losses + t.ties;
    return {
      key: t.key,
      name: t.name,
      gamesPlayed,
      wins: t.wins,
      losses: t.losses,
      ties: t.ties,
      pct: gamesPlayed > 0 ? t.wins / gamesPlayed : 0,
      gamesBack: null as number | null,
      rf: t.rf,
      ra: t.ra,
      diff: t.rf - t.ra,
    };
  });
  rows.sort((a, b) => b.wins - a.wins || b.pct - a.pct || b.diff - a.diff || collator.compare(a.name, b.name));

  // Games back are measured from the team furthest over .500, which need not be
  // the first row now that rows are ordered by wins, so no team is ever "ahead".
  const leader = rows.reduce<(typeof rows)[number] | undefined>(
    (best, row) => (!best || row.wins - row.losses > best.wins - best.losses ? row : best),
    undefined,
  );
  return rows.map((row) =>
    !leader || row === leader ? row : { ...row, gamesBack: (leader.wins - row.wins + (row.losses - leader.losses)) / 2 },
  );
}

/** Playoff games grouped by round, rounds in the order of their first game. */
export function groupPlayoffRounds(games: HistoryGame[]): { round: string; games: HistoryGame[] }[] {
  const rounds = new Map<string, HistoryGame[]>();
  for (const game of sortGames(games.filter((g) => g.isPlayoff))) {
    const round = game.round?.trim() || 'Playoffs';
    const list = rounds.get(round);
    if (list) list.push(game);
    else rounds.set(round, [game]);
  }
  return Array.from(rounds, ([round, list]) => ({ round, games: list }));
}

/** A stored game with the import it came from. */
export interface ImportedHistoryGame extends HistoryGame {
  batchId: string;
  importedAt: string;
  externalGameId: string | null;
}

/** Which game a stored row is: its day, start and two teams, else its game id. */
function sameGameKey(game: ImportedHistoryGame): string {
  if (game.gameDate) {
    const teams = [game.home.key, game.away.key].sort().join('|');
    return `day:${game.gameDate}|${game.gameTime ?? ''}|${teams}`;
  }
  return game.externalGameId ? `id:${game.externalGameId}` : `row:${game.id}`;
}

/**
 * One copy of each game when imports of a season overlap: where two imports
 * hold the same game (same day, start and teams; an undated game by its game
 * id), only the newest import's copy is kept. Games of one import are never
 * merged, so a doubleheader in one file stays two games.
 */
export function oneCopyPerGame<G extends ImportedHistoryGame>(games: G[]): G[] {
  const newestBatch = new Map<string, { batchId: string; importedAt: string }>();
  for (const game of games) {
    const key = sameGameKey(game);
    const current = newestBatch.get(key);
    const isNewer =
      !current ||
      game.importedAt > current.importedAt ||
      (game.importedAt === current.importedAt && game.batchId > current.batchId);
    if (isNewer) newestBatch.set(key, { batchId: game.batchId, importedAt: game.importedAt });
  }
  return games.filter((game) => newestBatch.get(sameGameKey(game))?.batchId === game.batchId);
}

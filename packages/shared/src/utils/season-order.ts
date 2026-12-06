import { SEASON_TERMS } from '../validation/team-seasons';

const YEAR = /\b(?:19|20)\d{2}\b/;
const TERM = new RegExp(`\\b(${SEASON_TERMS.join('|')})\\b`, 'i');

/**
 * Where a season name sits in time: its year and its term's place in that
 * year (Spring 0 … Winter 3, since Winter Y runs December Y into Y+1; -1 for
 * no term). Null when the name has no four-digit year.
 */
function seasonRank(name: string): [year: number, term: number] | null {
  const year = YEAR.exec(name);
  if (!year) return null;
  const term = TERM.exec(name);
  const termIndex = term
    ? SEASON_TERMS.findIndex((t) => t.toLowerCase() === term[1].toLowerCase())
    : -1;
  return [Number(year[0]), termIndex];
}

/**
 * Newest first: by year, then Winter, Fall, Summer, Spring, then names of
 * that year with no term. Names with no year come last, A–Z. Reads the year
 * and term anywhere in the name, so imported labels such as "2009 Summer
 * League" sort with "Summer 2009".
 */
export function compareSeasonNames(a: string, b: string): number {
  const rankA = seasonRank(a);
  const rankB = seasonRank(b);
  if (rankA && rankB) return rankB[0] - rankA[0] || rankB[1] - rankA[1] || a.localeCompare(b);
  if (rankA || rankB) return rankA ? -1 : 1;
  return a.localeCompare(b);
}

/**
 * The season name an imported season shows under: its label when the label
 * carries a four-digit year, else the label with the season's year added, so
 * two years both labelled "Summer" stay apart. An empty label is the year.
 */
export function importedSeasonName(label: string | null, year: number): string {
  const trimmed = label?.trim() ?? '';
  if (!trimmed) return String(year);
  return YEAR.test(trimmed) ? trimmed : `${trimmed} ${year}`;
}

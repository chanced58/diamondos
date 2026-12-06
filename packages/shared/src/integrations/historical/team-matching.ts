import { sourceIdentityKey, sourceTeamKey } from './player-matching';

/** Shortest whole name (as `sourceTeamKey`) that a near-miss spelling may match. */
const MIN_FUZZY_NAME_LENGTH = 6;
/** Most letters two whole names may differ by and still count as similar. */
const MAX_NAME_EDITS = 2;
/** A shared word must be at least this long for word containment to count. */
const MIN_SHARED_WORD_LENGTH = 3;

/**
 * A team name's words: `sourceTeamKey` (lowercase, accents and punctuation
 * dropped, spaces collapsed) split on spaces, without a leading "the".
 */
export function teamNameWords(name: string): string[] {
  const words = sourceTeamKey(name).split(' ').filter(Boolean);
  return words[0] === 'the' ? words.slice(1) : words;
}

/** Levenshtein distance between two strings. */
function editDistance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      const substitution = previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1);
      current.push(Math.min(previous[j] + 1, current[j - 1] + 1, substitution));
    }
    previous = current;
  }
  return previous[b.length];
}

function wordsContained(small: string[], large: string[]): boolean {
  if (small.length === 0) return false;
  if (!small.some((word) => word.length >= MIN_SHARED_WORD_LENGTH)) return false;
  const largeSet = new Set(large);
  return small.every((word) => largeSet.has(word));
}

function isSimilarName(a: string, b: string): boolean {
  const aWords = teamNameWords(a);
  const bWords = teamNameWords(b);
  const [small, large] = aWords.length <= bWords.length ? [aWords, bWords] : [bWords, aWords];
  if (wordsContained(small, large)) return true;
  const aKey = sourceTeamKey(a);
  const bKey = sourceTeamKey(b);
  if (aKey.length < MIN_FUZZY_NAME_LENGTH || bKey.length < MIN_FUZZY_NAME_LENGTH) return false;
  return editDistance(aKey, bKey) <= MAX_NAME_EDITS;
}

/**
 * The one team whose name is clearly like a source team's, for the import
 * wizard's suggestion: one name holds every word of the other ("Tigers" and
 * "Rockford Tigers", sharing a word of three or more letters), or the whole
 * names differ by at most two letters (six or more letters long). One similar
 * league team wins; otherwise one similar historical team; two or more equally
 * similar teams, or rows with no team, give nothing.
 */
export function findSimilarTeam<T extends { name: string }>(
  sourceName: string,
  leagueTeams: readonly T[],
  historicalTeams: readonly T[],
): T | null {
  if (!sourceTeamKey(sourceName)) return null;
  for (const teams of [leagueTeams, historicalTeams]) {
    const similar = teams.filter((team) => isSimilarName(sourceName, team.name));
    if (similar.length === 1) return similar[0];
    if (similar.length > 1) return null;
  }
  return null;
}

type NamedPlayer = { firstName: string; lastName: string; jerseyNumber: number | null };

/**
 * Every player with the same first and last name as a source player (case,
 * accents and punctuation ignored); nobody without both names.
 */
export function sameNamePlayers<T extends NamedPlayer>(source: NamedPlayer, players: readonly T[]): T[] {
  const first = sourceIdentityKey(source.firstName);
  const last = sourceIdentityKey(source.lastName);
  if (!first || !last) return [];
  return players.filter((p) => sourceIdentityKey(p.firstName) === first && sourceIdentityKey(p.lastName) === last);
}

/**
 * The one offered player with the same first and last name as a source
 * player (case, accents and punctuation ignored), for the import's Players
 * step. Several with that name: the one wearing the source's jersey, when
 * exactly one does. Otherwise, or without both names, nobody.
 */
export function findSameNamePlayer<T extends NamedPlayer>(source: NamedPlayer, players: readonly T[]): T | null {
  const sameName = sameNamePlayers(source, players);
  if (sameName.length === 1) return sameName[0];
  if (source.jerseyNumber === null) return null;
  const sameJersey = sameName.filter((p) => p.jerseyNumber === source.jerseyNumber);
  return sameJersey.length === 1 ? sameJersey[0] : null;
}

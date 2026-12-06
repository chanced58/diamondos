/**
 * The setup wizard's starting answer to "Some players may be under 18": no
 * for adult leagues (league type `adult` or level `adult_recreation`), yes for
 * every other level. Migration 20261211000000 backfilled existing leagues the
 * same way.
 */
export function defaultPlayersMayBeMinors(leagueType: string, level: string): boolean {
  return !(leagueType === 'adult' || level === 'adult_recreation');
}

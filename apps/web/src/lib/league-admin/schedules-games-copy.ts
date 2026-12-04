/**
 * What the "League schedules games" switch (`leagues.schedules_games`) trades
 * away, shown under every such switch, and the question asked before turning
 * it off on an existing league.
 */
export const SCHEDULES_GAMES_TRADE_OFF =
  'With it off, games coaches create count, and moving a player to another team rewrites where their past stats show.';

export function schedulesGamesOffQuestion(leagueName: string): string {
  return `Stop ${leagueName} scheduling its own games? ${SCHEDULES_GAMES_TRADE_OFF}`;
}

/**
 * Whether to go ahead with setting an existing league's switch to `next`:
 * turning it on goes ahead, turning it off asks first.
 */
export function confirmSchedulesGamesChange(
  next: boolean,
  leagueName: string,
  ask: (question: string) => boolean = (question) => window.confirm(question),
): boolean {
  if (next) return true;
  return ask(schedulesGamesOffQuestion(leagueName));
}

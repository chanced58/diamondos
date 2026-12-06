import type { HistoryGame, HistorySide } from '@/lib/league-home/history';

/** "Wed, Aug 12" from YYYY-MM-DD, read as a calendar day (no time zone shift). */
function formatGameDate(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

/** "7:00 PM" from the wall-clock HH:MM the file had. */
function formatGameTime(time: string): string {
  const [hours, minutes] = time.split(':').map(Number);
  const meridiem = hours >= 12 ? 'PM' : 'AM';
  return `${hours % 12 || 12}:${String(minutes).padStart(2, '0')} ${meridiem}`;
}

function cell(value: number | null): string {
  return value === null ? '—' : String(value);
}

function SideRow({
  side,
  won,
  game,
  showLine,
}: {
  side: HistorySide;
  won: boolean;
  game: HistoryGame;
  showLine: boolean;
}): JSX.Element {
  return (
    <div
      data-winner={won ? 'true' : undefined}
      className={`flex items-center justify-between gap-3 ${won ? 'font-semibold text-app-fg' : 'text-app-fg-muted'}`}
    >
      <span className="truncate">{side.name}</span>
      <span className="mono flex gap-3 tabular-nums">
        {!game.isForfeit && <span className="w-6 text-right">{cell(side.runs)}</span>}
        {showLine && (
          <>
            <span className="w-6 text-right">{cell(side.hits)}</span>
            <span className="w-6 text-right">{cell(side.errors)}</span>
          </>
        )}
      </span>
    </div>
  );
}

/** Imported games, away team over home team, the winner in bold. */
export function GameList({ games }: { games: HistoryGame[] }): JSX.Element {
  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {games.map((game) => {
        const showLine = [game.home, game.away].some((s) => s.hits !== null || s.errors !== null);
        const meta = [
          game.gameDate ? formatGameDate(game.gameDate) : null,
          game.gameTime ? formatGameTime(game.gameTime) : null,
          game.location,
        ].filter(Boolean);
        return (
          <li key={game.id} className="rounded-xl border border-app-border bg-app-surface px-4 py-3 text-sm">
            <div className="mb-2 flex items-center justify-between gap-2 text-xs text-app-fg-subtle">
              <span>{meta.join(' · ')}</span>
              <span className="flex items-center gap-3">
                {game.isForfeit && <span className="font-semibold uppercase tracking-wider">Forfeit</span>}
                {/* A forfeit has no runs column; its hits and errors keep their labels. */}
                {showLine && (
                  <span className="mono flex gap-3 font-semibold">
                    {!game.isForfeit && <span className="w-6 text-right">R</span>}
                    <span className="w-6 text-right">H</span>
                    <span className="w-6 text-right">E</span>
                  </span>
                )}
              </span>
            </div>
            <div className="space-y-1">
              <SideRow side={game.away} won={game.outcome === 'away'} game={game} showLine={showLine} />
              <SideRow side={game.home} won={game.outcome === 'home'} game={game} showLine={showLine} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

import type { JSX, ReactNode } from 'react';
import Link from 'next/link';
import type { PlatformStatus } from '@/lib/services/platform-status/load-platform-status';
import { formatCount } from '@/lib/services/platform-status/format';
import type { StatusLevel, StatusTile } from '@/lib/services/platform-status/types';

const LEVELS: Record<StatusLevel, { word: string; className: string }> = {
  ok: { word: 'OK', className: 'bg-green-50 text-green-700' },
  warning: { word: 'Warning', className: 'bg-amber-50 text-amber-800' },
  critical: { word: 'Critical', className: 'bg-red-50 text-red-700' },
  unknown: { word: 'Unknown', className: 'bg-gray-100 text-gray-700' },
};

function Tile({
  label,
  value,
  level,
  children,
}: {
  label: string;
  value: string;
  level?: StatusLevel;
  children: ReactNode;
}): JSX.Element {
  return (
    <div data-tile className="min-w-0 rounded-xl border border-gray-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <h2 className="text-sm text-gray-500">{label}</h2>
        {level && (
          <span
            className={`rounded-full px-2 py-0.5 text-xs font-medium ${LEVELS[level].className}`}
          >
            {LEVELS[level].word}
          </span>
        )}
      </div>
      <p className="mt-2 break-words text-lg font-semibold text-gray-900">{value}</p>
      <div className="mt-1 break-words text-sm text-gray-500">{children}</div>
    </div>
  );
}

/** The top row: is anything wrong right now? */
export function StatusTiles({ tiles }: { tiles: PlatformStatus['tiles'] }): JSX.Element {
  const leveled: [string, StatusTile][] = [
    ['Web server', tiles.server],
    ['Memory', tiles.memory],
    ['Database', tiles.database],
  ];
  const errorCount = tiles.errors.count;

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {leveled.map(([label, tile]) => (
        <Tile key={label} label={label} value={tile.value} level={tile.level}>
          {tile.detail}
        </Tile>
      ))}
      <Tile label="Errors, 24h" value={errorCount === null ? 'Unknown' : formatCount(errorCount)}>
        <Link href="/admin/errors" className="text-brand-700 hover:underline">
          View errors →
        </Link>
      </Tile>
    </div>
  );
}

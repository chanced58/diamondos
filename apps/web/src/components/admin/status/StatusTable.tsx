import type { JSX, ReactNode } from 'react';

/** A titled table that scrolls inside its own box, so a phone's page never does. */
export function StatusTable({
  title,
  note,
  columns,
  emptyText,
  children,
}: {
  title: string;
  note?: string;
  columns: string[];
  /** Shown in place of the table when there are no rows. */
  emptyText?: string;
  children: ReactNode;
}): JSX.Element {
  return (
    <div className="min-w-0">
      <h3 className="text-sm font-medium text-gray-900">{title}</h3>
      {note && <p className="text-xs text-gray-500">{note}</p>}
      {emptyText ? (
        <p className="mt-2 text-sm text-gray-500">{emptyText}</p>
      ) : (
        <div
          role="region"
          aria-label={title}
          tabIndex={0}
          className="mt-2 max-h-96 overflow-auto rounded-xl border border-gray-200 bg-white"
        >
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-gray-200 text-left text-gray-500">
                {columns.map((column) => (
                  <th key={column} className="whitespace-nowrap px-4 py-2 font-medium">
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>{children}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}

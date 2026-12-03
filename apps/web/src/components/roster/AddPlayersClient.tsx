'use client';

import type { ComponentProps, JSX } from 'react';
import { useState } from 'react';
import { RosterEntryTable } from './RosterEntryTable';

/**
 * The entry table on an add-players page. It keeps the players the page opened
 * with: a save refreshes the page before leaving it, and the new players would
 * otherwise flash as duplicates of their own rows.
 */
export function AddPlayersClient({ existing, ...table }: ComponentProps<typeof RosterEntryTable>): JSX.Element {
  const [existingAtOpen] = useState(existing);
  return <RosterEntryTable {...table} existing={existingAtOpen} />;
}

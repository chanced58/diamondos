'use server';

import { toRosterPlayerInput } from '@baseball/shared';
import type { RosterSaveResult } from '@/components/roster/RosterEntryTable';
import { saveRosterRows } from '@/lib/roster/save-roster-rows';
import { addRosterPlayers } from '@/lib/services/roster/add-roster-players';

export async function saveLeagueTeamPlayersAction(teamId: unknown, rows: unknown): Promise<RosterSaveResult> {
  return saveRosterRows(teamId, rows, (id) => `/league/admin/teams/${id}`, (db, userId, id, entryRows) =>
    addRosterPlayers(db, userId, { teamId: id, players: entryRows.map(toRosterPlayerInput) }),
  );
}

'use server';

import { toOpponentPlayerInput } from '@baseball/shared';
import type { RosterSaveResult } from '@/components/roster/RosterEntryTable';
import { saveRosterRows } from '@/lib/roster/save-roster-rows';
import { addOpponentRosterPlayers } from '@/lib/services/league-admin/opponent-roster';

export async function saveOpponentPlayersAction(teamId: unknown, rows: unknown): Promise<RosterSaveResult> {
  return saveRosterRows(teamId, rows, (id) => `/league/admin/opponent-teams/${id}`, (db, userId, opponentTeamId, entryRows) =>
    addOpponentRosterPlayers(db, userId, { opponentTeamId, players: entryRows.map(toOpponentPlayerInput) }),
  );
}

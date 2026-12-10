import type { HistoricalLeaguePlayerDetails } from '@/lib/services/league-admin/league-players';

/** What every tab of the history player dialog receives. */
export type HistoryTabProps = {
  leagueId: string;
  details: HistoricalLeaguePlayerDetails;
  /** Called after a successful write; `note` is a follow-up message to show, if any. */
  onDone: (note: string | null) => void;
};

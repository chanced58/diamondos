import {
  formatBattingPct,
  formatBattingRate,
  formatInningsPitched,
  formatPitchesThrown,
  type BattingStats,
  type PitchingStats,
  type StatCell,
} from '@baseball/shared';

/** The recruiting profile's batting line, formatted, in display order (web and app). */
export function battingCells(stats: BattingStats): StatCell[] {
  return [
    { label: 'AVG', value: formatBattingRate(stats.avg) },
    { label: 'OBP', value: formatBattingRate(stats.obp) },
    { label: 'SLG', value: formatBattingRate(stats.slg) },
    { label: 'OPS', value: formatBattingRate(stats.ops) },
    { label: 'G', value: stats.gamesAppeared.toString() },
    { label: 'PA', value: stats.plateAppearances.toString() },
    { label: 'AB', value: stats.atBats.toString() },
    { label: 'H', value: stats.hits.toString() },
    { label: '2B', value: stats.doubles.toString() },
    { label: '3B', value: stats.triples.toString() },
    { label: 'HR', value: stats.homeRuns.toString() },
    { label: 'RBI', value: stats.rbi.toString() },
    { label: 'BB', value: stats.walks.toString() },
    { label: 'K', value: stats.strikeouts.toString() },
    { label: 'K%', value: formatBattingPct(stats.kPct) },
    { label: 'wOBA', value: formatBattingRate(stats.woba) },
  ];
}

/** The recruiting profile's pitching line, formatted, in display order (web and app). */
export function pitchingCells(stats: PitchingStats): StatCell[] {
  return [
    { label: 'IP', value: formatInningsPitched(stats.inningsPitchedOuts) },
    { label: 'ERA', value: isFinite(stats.era) ? stats.era.toFixed(2) : '—' },
    { label: 'WHIP', value: isFinite(stats.whip) ? stats.whip.toFixed(2) : '—' },
    { label: 'K', value: stats.strikeouts.toString() },
    { label: 'BB', value: stats.walksAllowed.toString() },
    { label: 'H', value: stats.hitsAllowed.toString() },
    { label: 'PC', value: formatPitchesThrown(stats) },
    { label: 'STR%', value: isFinite(stats.strikePercentage) ? `${(stats.strikePercentage * 100).toFixed(0)}%` : '—' },
  ];
}

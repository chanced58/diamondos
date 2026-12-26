import type { PitchingStats } from '@baseball/shared';

/** Per imported GameChanger pitcher: the counts his export gave (`GameStatsBundle.importedPitching`). */
export type ImportedPitchingCounts = Record<string, { pitches: number; battersFaced: number | undefined }>;

export interface PitchingCounts {
  /** False for an imported line: it has totals but no pitch-by-pitch detail (strikes, 3-0 counts). */
  pitchByPitch: boolean;
  /** Undefined when nobody counted them. */
  pitches: number | undefined;
  /** Undefined when the export didn't say. */
  battersFaced: number | undefined;
}

/**
 * A pitcher's pitches and batters faced as a box score shows them. The
 * reducers count pitches only from plays, so an imported GameChanger pitcher's
 * come from his export; zero pitches there means nobody counted them.
 */
export function pitchingCountsOf(
  s: Pick<PitchingStats, 'playerId' | 'totalPitches' | 'totalPAs'>,
  importedPitching: ImportedPitchingCounts,
): PitchingCounts {
  const imported = importedPitching[s.playerId];
  if (!imported) return { pitchByPitch: true, pitches: s.totalPitches, battersFaced: s.totalPAs };
  return { pitchByPitch: false, pitches: imported.pitches || undefined, battersFaced: imported.battersFaced };
}

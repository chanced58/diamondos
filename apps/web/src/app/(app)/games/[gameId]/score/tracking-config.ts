import { Feature } from '@baseball/shared';

/** What the web scorer captures on each pitch and batted ball. */
export type ScoringConfig = {
  pitchType: boolean;
  pitchLocation: boolean;
  sprayChart: boolean;
};

/**
 * Which tracking the game's team plan allows: pitch type and pitch location
 * follow `pitch_type_location`, the spray chart follows `spray_charts`
 * (the same split `startGameTracking` applies at game start).
 */
export type PlanTracking = {
  pitchTypeLocation: boolean;
  sprayCharts: boolean;
};

/** Every kind of tracking allowed: the demo scorers and a team with both features. */
export const FULL_PLAN_TRACKING: PlanTracking = { pitchTypeLocation: true, sprayCharts: true };

export function planTrackingFor(teamFeatures: ReadonlySet<Feature>): PlanTracking {
  return {
    pitchTypeLocation: teamFeatures.has(Feature.PITCH_TYPE_LOCATION),
    sprayCharts: teamFeatures.has(Feature.SPRAY_CHARTS),
  };
}

/**
 * The tracking the scorer actually uses: the coach's choice (from GAME_START,
 * or changed in Scoring options) with everything the plan lacks forced off,
 * so a game started before a downgrade stops capturing it. Unchanged when the
 * plan allows everything.
 */
export function clampScoringConfig(config: ScoringConfig, plan: PlanTracking): ScoringConfig {
  return {
    pitchType: plan.pitchTypeLocation && config.pitchType,
    pitchLocation: plan.pitchTypeLocation && config.pitchLocation,
    sprayChart: plan.sprayCharts && config.sprayChart,
  };
}

/**
 * The scoring config recorded in a GAME_START payload. Missing toggles read
 * as on (games started before the toggles existed). Games started on mobile
 * carry `hitLocationEnabled` instead of `sprayChartEnabled` (same capture),
 * so a web takeover inherits the phone's choice.
 */
export function scoringConfigFromGameStart(payload: Record<string, unknown>): ScoringConfig {
  return {
    pitchType: payload.pitchTypeEnabled !== false,
    pitchLocation: payload.pitchLocationEnabled !== false,
    sprayChart: (payload.sprayChartEnabled ?? payload.hitLocationEnabled) !== false,
  };
}

/** The Scoring options note naming the tracking the plan leaves out; null when it includes everything. */
export function planTrackingNote(plan: PlanTracking): string | null {
  const missing = [
    plan.pitchTypeLocation ? null : 'pitch type & location',
    plan.sprayCharts ? null : 'spray charts',
  ].filter((label): label is string => label !== null);
  if (missing.length === 0) return null;
  return `This team's plan doesn't include ${missing.join(' or ')}.`;
}

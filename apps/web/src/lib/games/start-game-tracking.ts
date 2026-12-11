import { Feature } from '@baseball/shared';

/**
 * The GAME_START tracking toggles the web start records: the coach's choices
 * from the Start Game form (missing reads as on), with every toggle the team's
 * plan lacks forced off — pitch type and pitch location follow
 * `pitch_type_location`, the spray chart follows `spray_charts`.
 *
 * When the plan lacks spray charts it also records `hitLocationEnabled: false`,
 * the key the mobile scorer reads for its field pop-up, so a phone continuing
 * a web-started game doesn't ask for hit locations either. With the feature
 * the payload is unchanged from before (no `hitLocationEnabled`).
 */
export interface StartGameTracking {
  pitchTypeEnabled: boolean;
  pitchLocationEnabled: boolean;
  sprayChartEnabled: boolean;
  hitLocationEnabled?: false;
}

export function startGameTracking(
  formData: Pick<FormData, 'get'>,
  teamFeatures: ReadonlySet<Feature>,
): StartGameTracking {
  const pitchTypeLocation = teamFeatures.has(Feature.PITCH_TYPE_LOCATION);
  const sprayCharts = teamFeatures.has(Feature.SPRAY_CHARTS);
  return {
    pitchTypeEnabled: pitchTypeLocation && formData.get('pitchTypeEnabled') !== 'false',
    pitchLocationEnabled: pitchTypeLocation && formData.get('pitchLocationEnabled') !== 'false',
    sprayChartEnabled: sprayCharts && formData.get('sprayChartEnabled') !== 'false',
    ...(sprayCharts ? {} : { hitLocationEnabled: false as const }),
  };
}

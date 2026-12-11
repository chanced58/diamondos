import { Feature } from '@baseball/shared';
import {
  FULL_PLAN_TRACKING,
  clampScoringConfig,
  planTrackingFor,
  planTrackingNote,
  scoringConfigFromGameStart,
} from '../tracking-config';

const allOn = { pitchType: true, pitchLocation: true, sprayChart: true };

describe('planTrackingFor', () => {
  it('should allow each kind of tracking only when the team has its feature', () => {
    expect(planTrackingFor(new Set([Feature.PITCH_TYPE_LOCATION, Feature.SPRAY_CHARTS]))).toEqual(FULL_PLAN_TRACKING);
    expect(planTrackingFor(new Set([Feature.PITCH_TYPE_LOCATION]))).toEqual({ pitchTypeLocation: true, sprayCharts: false });
    expect(planTrackingFor(new Set([Feature.SPRAY_CHARTS]))).toEqual({ pitchTypeLocation: false, sprayCharts: true });
    expect(planTrackingFor(new Set())).toEqual({ pitchTypeLocation: false, sprayCharts: false });
  });
});

describe('clampScoringConfig', () => {
  it('should keep the coach choice unchanged when the plan includes everything', () => {
    const choice = { pitchType: false, pitchLocation: true, sprayChart: false };
    expect(clampScoringConfig(choice, FULL_PLAN_TRACKING)).toEqual(choice);
    expect(clampScoringConfig(allOn, FULL_PLAN_TRACKING)).toEqual(allOn);
  });

  it('should turn off pitch type and location for a game started before a downgrade', () => {
    expect(clampScoringConfig(allOn, { pitchTypeLocation: false, sprayCharts: true })).toEqual({
      pitchType: false,
      pitchLocation: false,
      sprayChart: true,
    });
  });

  it('should turn off the spray chart when the plan lacks spray charts', () => {
    expect(clampScoringConfig(allOn, { pitchTypeLocation: true, sprayCharts: false })).toEqual({
      pitchType: true,
      pitchLocation: true,
      sprayChart: false,
    });
  });

  it('should never turn on tracking the coach turned off', () => {
    const off = { pitchType: false, pitchLocation: false, sprayChart: false };
    expect(clampScoringConfig(off, FULL_PLAN_TRACKING)).toEqual(off);
  });
});

describe('scoringConfigFromGameStart', () => {
  it('should read missing toggles as on', () => {
    expect(scoringConfigFromGameStart({})).toEqual(allOn);
  });

  it('should read the web toggles', () => {
    expect(
      scoringConfigFromGameStart({ pitchTypeEnabled: false, pitchLocationEnabled: true, sprayChartEnabled: false }),
    ).toEqual({ pitchType: false, pitchLocation: true, sprayChart: false });
  });

  it('should take a mobile game hit location choice for the spray chart', () => {
    expect(scoringConfigFromGameStart({ hitLocationEnabled: false }).sprayChart).toBe(false);
    expect(scoringConfigFromGameStart({ sprayChartEnabled: true, hitLocationEnabled: false }).sprayChart).toBe(true);
  });
});

describe('planTrackingNote', () => {
  it('should say nothing when the plan includes everything', () => {
    expect(planTrackingNote(FULL_PLAN_TRACKING)).toBeNull();
  });

  it('should name what the plan leaves out', () => {
    expect(planTrackingNote({ pitchTypeLocation: false, sprayCharts: true })).toBe(
      "This team's plan doesn't include pitch type & location.",
    );
    expect(planTrackingNote({ pitchTypeLocation: true, sprayCharts: false })).toBe(
      "This team's plan doesn't include spray charts.",
    );
    expect(planTrackingNote({ pitchTypeLocation: false, sprayCharts: false })).toBe(
      "This team's plan doesn't include pitch type & location or spray charts.",
    );
  });
});

import { chooseSeasonView, defaultSeason, seasonSource, type SeasonRow } from '../season-view';

const played = (season: string): SeasonRow => ({ season, hasLivePlay: true, hasImport: false });
const imported = (season: string): SeasonRow => ({ season, hasLivePlay: false, hasImport: true });
const empty = (season: string): SeasonRow => ({ season, hasLivePlay: false, hasImport: false });

describe('chooseSeasonView', () => {
  it('should default to the current season and list it even with no rows', () => {
    const view = chooseSeasonView([played('Spring 2026')], 'Fall 2026');
    expect(view.season).toBe('Fall 2026');
    expect(view.options.map((o) => o.season)).toEqual(['Fall 2026', 'Spring 2026']);
    expect(view.options[0]).toMatchObject({ current: true, imported: false });
  });

  it('should fall back to the newest season with no current season', () => {
    expect(chooseSeasonView([played('Spring 2025'), played('Spring 2026')], null).season).toBe('Spring 2026');
  });

  it('should read imported rows when live rows show no play', () => {
    const rows: SeasonRow[] = [{ season: 'Summer 2009', hasLivePlay: false, hasImport: true }];
    const view = chooseSeasonView(rows, null, 'Summer 2009');
    expect(view.source).toBe('import');
    expect(view.options[0]).toMatchObject({ season: 'Summer 2009', imported: true });
  });

  it('should prefer live rows once the season is played', () => {
    const rows: SeasonRow[] = [{ season: 'Summer 2009', hasLivePlay: true, hasImport: true }];
    const view = chooseSeasonView(rows, null, 'Summer 2009');
    expect(view.source).toBe('live');
    expect(view.options[0].imported).toBe(false);
  });

  it('should flag an unplayed current season and point to the newest played one', () => {
    const view = chooseSeasonView([empty('Fall 2026'), played('Spring 2026'), imported('Summer 2009')], 'Fall 2026');
    expect(view.notStarted).toEqual({ latestPlayed: 'Spring 2026' });
  });

  it('should point to an imported season when nothing was played here', () => {
    const view = chooseSeasonView([imported('Summer 2009')], 'Fall 2026');
    expect(view.notStarted).toEqual({ latestPlayed: 'Summer 2009' });
  });

  it('should not flag a past season that was never played', () => {
    expect(chooseSeasonView([empty('Spring 2025')], 'Fall 2026', 'Spring 2025').notStarted).toBeNull();
  });

  it('should fall back to the default season for an unknown request, so the picker shows what the page shows', () => {
    const view = chooseSeasonView([played('Spring 2026'), played('Fall 2025')], 'Spring 2026', 'Bogus');
    expect(view).toMatchObject({ season: 'Spring 2026', source: 'live', notStarted: null });
    expect(view.options.map((o) => o.season)).toEqual(['Spring 2026', 'Fall 2025']);
  });

  it('should sort options newest first by date', () => {
    const view = chooseSeasonView([played('Summer 2025'), played('Spring 2026'), imported('Fall 2009')], null);
    expect(view.options.map((o) => o.season)).toEqual(['Spring 2026', 'Summer 2025', 'Fall 2009']);
  });
});

describe('seasonSource', () => {
  it('should read import only for an unplayed imported season', () => {
    expect(seasonSource(imported('Summer 2009'))).toBe('import');
    expect(seasonSource({ season: 'X', hasLivePlay: true, hasImport: true })).toBe('live');
    expect(seasonSource(empty('Y'))).toBe('live');
    expect(seasonSource(undefined)).toBe('live');
  });
});

describe('defaultSeason', () => {
  it('should be the season a page with no ?season= shows, whichever season is being viewed', () => {
    const rows = [played('Spring 2026'), played('Fall 2026')];
    expect(defaultSeason(chooseSeasonView(rows, 'Spring 2026', 'Fall 2026').options)).toBe('Spring 2026');
    expect(defaultSeason(chooseSeasonView(rows, null, 'Spring 2026').options)).toBe('Fall 2026');
    expect(defaultSeason([])).toBeUndefined();
  });
});

import { compareSeasonNames, importedSeasonName } from '../season-order';

describe('compareSeasonNames', () => {
  it('should sort newest first by year, then Winter, Fall, Summer, Spring', () => {
    expect(['Spring 2026', 'Summer 2025', 'Fall 2026', 'Winter 2025', 'Spring 2025'].sort(compareSeasonNames)).toEqual([
      'Fall 2026',
      'Spring 2026',
      'Winter 2025',
      'Summer 2025',
      'Spring 2025',
    ]);
  });

  it('should read a year and term anywhere in an imported label', () => {
    expect(['2009 Summer League', 'Spring 2010'].sort(compareSeasonNames)).toEqual(['Spring 2010', '2009 Summer League']);
  });

  it('should put a year-only name after the terms of that year and yearless names last', () => {
    expect(['Open League', '2024', 'Fall 2024'].sort(compareSeasonNames)).toEqual(['Fall 2024', '2024', 'Open League']);
  });

  it('should order yearless names alphabetically', () => {
    expect(['Zeta', 'Alpha'].sort(compareSeasonNames)).toEqual(['Alpha', 'Zeta']);
  });
});

describe('importedSeasonName', () => {
  it('should keep a label with a year and add the year to one without', () => {
    expect(importedSeasonName('  Summer 2009 ', 2009)).toBe('Summer 2009');
    expect(importedSeasonName('Summer', 2009)).toBe('Summer 2009');
    expect(importedSeasonName(null, 2009)).toBe('2009');
    expect(importedSeasonName('   ', 2009)).toBe('2009');
  });
});

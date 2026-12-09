import { mergeAwardSeasons, missingChampionSeasons, pickSectionSeason } from '../seasons';

describe('mergeAwardSeasons', () => {
  it('should list a season that only has winners, e.g. after its import was undone', () => {
    const seasons = mergeAwardSeasons({
      snapshotSeasons: ['2025 Summer'],
      currentSeason: null,
      addedSeasons: [],
      winnerSeasons: ['2023 Summer'],
    });
    expect(seasons.map((s) => s.season)).toEqual(['2025 Summer', '2023 Summer']);
    expect(seasons[1]).toEqual({ season: '2023 Summer', isCurrent: false, addedHere: false, hasWinners: true });
    expect(seasons[0]?.hasWinners).toBe(false);
  });

  it('should merge "2015 summer" added here with "2015 Summer" from the snapshot once, keeping the snapshot spelling', () => {
    const seasons = mergeAwardSeasons({
      snapshotSeasons: ['2015 Summer'],
      currentSeason: null,
      addedSeasons: ['2015 summer'],
      winnerSeasons: [],
    });
    expect(seasons).toEqual([{ season: '2015 Summer', isCurrent: false, addedHere: true, hasWinners: false }]);
  });

  it("should keep the winners' spelling when a later import names their season in another case", () => {
    const seasons = mergeAwardSeasons({
      snapshotSeasons: ['2015 Summer'],
      currentSeason: null,
      addedSeasons: ['2015 summer'],
      winnerSeasons: ['2015 summer'],
    });
    expect(seasons).toEqual([{ season: '2015 summer', isCurrent: false, addedHere: true, hasWinners: true }]);
    expect(missingChampionSeasons(seasons, new Set(['2015 summer']))).toEqual([]);
  });

  it('should mark the current season and never call it missing a champion', () => {
    const seasons = mergeAwardSeasons({
      snapshotSeasons: ['2025 Summer', '2024 Summer'],
      currentSeason: '2026 Summer',
      addedSeasons: ['2015 Summer'],
      winnerSeasons: ['2025 Summer'],
    });
    expect(seasons.map((s) => s.season)).toEqual(['2026 Summer', '2025 Summer', '2024 Summer', '2015 Summer']);
    expect(seasons[0]?.isCurrent).toBe(true);
    expect(missingChampionSeasons(seasons, new Set(['2025 Summer']))).toEqual(['2024 Summer', '2015 Summer']);
  });
});

describe('pickSectionSeason', () => {
  it('should show the page season when it has entries, else the newest season with entries as a fallback, else null', () => {
    expect(pickSectionSeason('2025 Summer', ['2025 Summer', '2024 Summer'])).toEqual({
      season: '2025 Summer',
      isFallback: false,
    });
    expect(pickSectionSeason('2026 Summer', ['2024 Summer', '2025 Summer'])).toEqual({
      season: '2025 Summer',
      isFallback: true,
    });
    expect(pickSectionSeason('2026 Summer', [])).toBeNull();
    expect(pickSectionSeason('2015 Summer', ['2015 summer'])).toEqual({ season: '2015 summer', isFallback: false });
  });
});

import { addPlayerSheetCopy, possessive, theirPitcherStripLabel } from '../scorer-copy';

describe('possessive', () => {
  it("should add 's to a team name", () => {
    expect(possessive('Riverside Away')).toBe("Riverside Away's");
  });

  it('should add only an apostrophe to a name ending in s', () => {
    expect(possessive('Huskies')).toBe("Huskies'");
  });
});

describe('addPlayerSheetCopy', () => {
  it("should name the team whose order a batter joins", () => {
    expect(addPlayerSheetCopy('batter', 'Riverside Away')).toEqual({
      lead: "Goes to the end of Riverside Away's order.",
      submit: "Add to Riverside Away's order",
    });
  });

  it('should name the team a new pitcher takes the mound for', () => {
    expect(addPlayerSheetCopy('pitcher', 'Riverside Home')).toEqual({
      lead: 'Takes the mound for Riverside Home now.',
      submit: 'Put in to pitch',
    });
  });
});

describe('theirPitcherStripLabel', () => {
  it('should ask for their pitcher when none is set', () => {
    expect(theirPitcherStripLabel(null)).toEqual({ label: 'Set their pitcher ▸', needsPitcher: true });
  });

  it('should name their pitcher when one is set', () => {
    expect(theirPitcherStripLabel('#12 Sam Ortiz')).toEqual({ label: '#12 Sam Ortiz ▸', needsPitcher: false });
  });
});

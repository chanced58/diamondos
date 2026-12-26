import { dropFielder, EMPTY_FIELD_PLAY, placeBall, pressFielder } from '../field-play';

const p = { sprayX: 0.34, sprayY: 0.62 };

describe('placeBall', () => {
  it('should give the ball to the nearest fielder', () => {
    expect(placeBall(p, true)).toEqual({ location: p, firstFielder: 6, sequence: [6] });
  });

  it('should name no fielder when none applies', () => {
    expect(placeBall(p, false)).toEqual({ location: p, firstFielder: null, sequence: [] });
  });
});

describe('dropFielder', () => {
  it('should make the dropped fielder the first fielder at that spot', () => {
    expect(dropFielder(5, p)).toEqual({ location: p, firstFielder: 5, sequence: [5] });
  });
});

describe('pressFielder', () => {
  it.each(['first_fielder', 'throws'] as const)(
    'should do nothing without a location (%s)',
    (taps) => {
      expect(pressFielder(EMPTY_FIELD_PLAY, 6, taps)).toBe(EMPTY_FIELD_PLAY);
    },
  );

  it('should replace the first fielder', () => {
    expect(pressFielder(dropFielder(6, p), 4, 'first_fielder')).toEqual({
      location: p,
      firstFielder: 4,
      sequence: [4],
    });
  });

  it('should clear the first fielder when he is the one tapped', () => {
    expect(pressFielder(dropFielder(6, p), 6, 'first_fielder')).toEqual({
      location: p,
      firstFielder: null,
      sequence: [],
    });
  });

  it('should add each tap as a throw', () => {
    const relayed = pressFielder(pressFielder(dropFielder(6, p), 4, 'throws'), 3, 'throws');
    expect(relayed).toEqual({ location: p, firstFielder: 6, sequence: [6, 4, 3] });
  });

  it('should ignore a fielder throwing to himself', () => {
    expect(pressFielder(dropFielder(3, p), 3, 'throws').sequence).toEqual([3]);
  });

  it('should let the ball come back to the first fielder', () => {
    const back = pressFielder(pressFielder(dropFielder(3, p), 6, 'throws'), 3, 'throws');
    expect(back).toEqual({ location: p, firstFielder: 3, sequence: [3, 6, 3] });
  });

  it('should start the sequence when the ball has no first fielder', () => {
    expect(pressFielder(placeBall(p, false), 4, 'throws')).toEqual({
      location: p,
      firstFielder: 4,
      sequence: [4],
    });
  });

  it('should build a skipped sequence from the first fielder at the ball', () => {
    const skipped = { location: p, firstFielder: 6, sequence: [] };
    expect(pressFielder(skipped, 3, 'throws')).toEqual({ location: p, firstFielder: 6, sequence: [6, 3] });
    expect(pressFielder(skipped, 6, 'throws')).toEqual({ location: p, firstFielder: 6, sequence: [6] });
  });

  it('should stop at five positions unless given a larger max', () => {
    const full = { location: p, firstFielder: 6, sequence: [6, 4, 3, 2, 5] };
    expect(pressFielder(full, 1, 'throws')).toEqual(full);
    expect(pressFielder(full, 1, 'throws', 8).sequence).toEqual([6, 4, 3, 2, 5, 1]);
    expect(full.sequence).toEqual([6, 4, 3, 2, 5]);
  });
});

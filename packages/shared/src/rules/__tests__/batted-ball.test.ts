import {
  appendThrow,
  FIELDER_SPRAY_POSITIONS,
  fielderMarkerPoints,
  fieldPointFromSpray,
  hardHitAnswerFrom,
  hardHitField,
  likeliestOutKind,
  nearestFielder,
  repeatThrow,
  SPRAY_FIELD,
  sprayFromDrop,
  sprayFromFieldPoint,
  toggleHardHit,
  undoThrow,
} from '../batted-ball';

describe('sprayFromFieldPoint', () => {
  it('should put home plate at the bottom centre of the spray space', () => {
    expect(sprayFromFieldPoint(120, 185)).toEqual({ sprayX: 0.5, sprayY: 0 });
  });

  it('should match web at the left foul pole, clamping x to the edge', () => {
    const { sprayX, sprayY } = sprayFromFieldPoint(14, 79);
    expect(sprayX).toBe(0);
    expect(sprayY).toBeCloseTo(0.7067, 4);
  });

  it('should match web at the right foul pole, clamping x to the edge', () => {
    const { sprayX, sprayY } = sprayFromFieldPoint(226, 79);
    expect(sprayX).toBe(1);
    expect(sprayY).toBeCloseTo(0.7067, 4);
  });

  it('should put the deep centre-field wall at sprayY 1', () => {
    expect(sprayFromFieldPoint(120, 35)).toEqual({ sprayX: 0.5, sprayY: 1 });
  });

  it('should clamp a tap beyond the wall to sprayY 1', () => {
    expect(sprayFromFieldPoint(120, 5).sprayY).toBe(1);
  });

  it('should place first base where web does', () => {
    const { sprayX, sprayY } = sprayFromFieldPoint(165, 140);
    expect(sprayX).toBeCloseTo(0.8, 10);
    expect(sprayY).toBeCloseTo(0.3, 10);
  });
});

describe('fieldPointFromSpray', () => {
  it('should round-trip a point inside the field', () => {
    const { sprayX, sprayY } = sprayFromFieldPoint(165, 140);
    const { x, y } = fieldPointFromSpray(sprayX, sprayY);
    expect(x).toBeCloseTo(165, 10);
    expect(y).toBeCloseTo(140, 10);
  });
});

describe('nearestFielder', () => {
  it('should give a deep fly to centre to the centre fielder', () => {
    expect(nearestFielder(0.5, 0.97)).toBe(8);
  });

  it('should give a ball up the third-base line to the third baseman', () => {
    expect(nearestFielder(0.25, 0.33)).toBe(5);
  });

  it('should give a grounder nudged toward second but nearer short to the shortstop', () => {
    expect(nearestFielder(0.42, 0.58)).toBe(6);
  });

  it('should give a bunt near the plate to the catcher', () => {
    expect(nearestFielder(0.5, 0.06)).toBe(2);
  });
});

describe('FIELDER_SPRAY_POSITIONS', () => {
  it('should leave 8pt between 40pt circles on a 311pt field', () => {
    const scale = 311 / SPRAY_FIELD.width;
    const points = Object.values(FIELDER_SPRAY_POSITIONS).map((spot) =>
      fieldPointFromSpray(spot.sprayX, spot.sprayY),
    );
    points.forEach((a, i) => {
      for (const b of points.slice(i + 1)) {
        expect(Math.hypot(a.x - b.x, a.y - b.y) * scale).toBeGreaterThanOrEqual(48);
      }
    });
  });

  it('should make each spot its own nearest fielder', () => {
    for (let position = 1; position <= 9; position++) {
      const spot = FIELDER_SPRAY_POSITIONS[position];
      expect(nearestFielder(spot.sprayX, spot.sprayY)).toBe(position);
    }
  });
});

describe('fielderMarkerPoints', () => {
  const spotOf = (position: number) => {
    const spot = FIELDER_SPRAY_POSITIONS[position];
    return fieldPointFromSpray(spot.sprayX, spot.sprayY);
  };

  it('should stand the first fielder at the ball', () => {
    const points = fielderMarkerPoints({ x: 60, y: 60 }, 6, 28);
    expect(points[6]).toEqual({ x: 60, y: 60 });
    expect(points[4]).toEqual(spotOf(4));
  });

  it('should move a circle straight away from the ball to keep it clear', () => {
    const spot = spotOf(4);
    const points = fielderMarkerPoints({ x: spot.x - 10, y: spot.y }, 6, 28);
    expect(points[4].x).toBeCloseTo(spot.x + 11, 10);
    expect(points[4].y).toBeCloseTo(spot.y, 10);
  });

  it('should move a circle under the ball toward the middle of the field', () => {
    const spot = spotOf(8);
    const points = fielderMarkerPoints(spot, 6, 28);
    expect(points[8].x).toBeCloseTo(spot.x, 10);
    expect(points[8].y).toBeCloseTo(spot.y + 21, 10);
  });

  it('should not push a covered circle onto another fielder on a narrow phone', () => {
    // A 40pt circle on a 296pt field, with the centre fielder dropped on left field.
    const size = (40 * SPRAY_FIELD.width) / 296;
    const points = fielderMarkerPoints(spotOf(7), 8, size);
    expect(points[6]).toEqual(spotOf(6));
    expect(Math.hypot(points[7].x - points[6].x, points[7].y - points[6].y)).toBeGreaterThanOrEqual(0.7 * size);
  });

  it('should keep every circle reachable wherever the ball lands', () => {
    const failures: string[] = [];
    const balls = Object.keys(FIELDER_SPRAY_POSITIONS).map((position) => spotOf(Number(position)));
    for (let x = 45; x <= 195; x += 3) {
      for (let y = 35; y <= 185; y += 3) balls.push({ x, y });
    }
    // The web's circle, and a 40pt one on the fields of 375, 360 and 320pt phones.
    for (const size of [28, 30.9, 32.5, 37.5]) {
      for (const { x, y } of balls) {
        for (let first = 1; first <= 9; first++) {
          const points = Object.values(fielderMarkerPoints({ x, y }, first, size));
          const inside = points.every(
            (p) => p.x >= 0 && p.x <= SPRAY_FIELD.width && p.y >= 0 && p.y <= SPRAY_FIELD.height,
          );
          const apart = points.every((a, i) =>
            points.slice(i + 1).every((b) => Math.hypot(a.x - b.x, a.y - b.y) >= 0.7 * size),
          );
          if (!inside || !apart) failures.push(`size ${size} ball ${x},${y} first ${first}`);
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it('should move nobody aside when there is no first fielder', () => {
    const points = fielderMarkerPoints(spotOf(4), null, 28);
    for (let position = 1; position <= 9; position++) {
      expect(points[position]).toEqual(spotOf(position));
    }
  });

  it('should leave everyone at their spot without a ball', () => {
    expect(fielderMarkerPoints(null, 6, 28)[6]).toEqual(spotOf(6));
  });
});

describe('sprayFromDrop', () => {
  it('should be null outside the drawing', () => {
    expect(sprayFromDrop(-1, 50)).toBeNull();
    expect(sprayFromDrop(241, 50)).toBeNull();
    expect(sprayFromDrop(50, -1)).toBeNull();
    expect(sprayFromDrop(50, 201)).toBeNull();
  });

  it("should accept a drop on the drawing's edges", () => {
    expect(sprayFromDrop(0, 0)).not.toBeNull();
    expect(sprayFromDrop(SPRAY_FIELD.width, SPRAY_FIELD.height)).not.toBeNull();
  });

  it('should read a drop inside the drawing as a tap there', () => {
    expect(sprayFromDrop(120, 35)).toEqual({ sprayX: 0.5, sprayY: 1 });
  });
});

describe('appendThrow', () => {
  it('should add the next fielder to the sequence', () => {
    expect(appendThrow([6], 3)).toEqual([6, 3]);
  });

  it('should not grow past five positions', () => {
    expect(appendThrow([6, 4, 3, 4, 3], 1)).toEqual([6, 4, 3, 4, 3]);
  });

  it('should ignore a fielder throwing to himself', () => {
    expect(appendThrow([6], 6)).toEqual([6]);
  });

  it('should not mutate the sequence it was given', () => {
    const sequence = [6];
    appendThrow(sequence, 3);
    expect(sequence).toEqual([6]);
  });
});

describe('repeatThrow', () => {
  it('should give the last fielder another turn, for a second putout of his own', () => {
    expect(repeatThrow([6, 3])).toEqual([6, 3, 3]);
  });

  it('should have nobody to repeat in an empty sequence', () => {
    expect(repeatThrow([])).toEqual([]);
  });

  it('should stay within the cap', () => {
    expect(repeatThrow([6, 4, 3, 4, 3])).toEqual([6, 4, 3, 4, 3]);
    expect(repeatThrow([6, 4, 3, 4, 3], 8)).toEqual([6, 4, 3, 4, 3, 3]);
  });
});

describe('undoThrow', () => {
  it('should remove the last throw', () => {
    expect(undoThrow([6, 4, 3])).toEqual([6, 4]);
  });

  it('should never remove the first fielder', () => {
    expect(undoThrow([6])).toEqual([6]);
  });

  it('should leave an empty sequence empty', () => {
    expect(undoThrow([])).toEqual([]);
  });
});

describe('likeliestOutKind', () => {
  it('should call a ball at an outfielder a flyout', () => {
    for (const p of [7, 8, 9]) {
      const { sprayX, sprayY } = FIELDER_SPRAY_POSITIONS[p];
      expect(likeliestOutKind(sprayX, sprayY)).toBe('flyout');
    }
  });

  it('should call a ball at an infielder or the pitcher a groundout', () => {
    for (const p of [1, 3, 4, 5, 6]) {
      const { sprayX, sprayY } = FIELDER_SPRAY_POSITIONS[p];
      expect(likeliestOutKind(sprayX, sprayY)).toBe('groundout');
    }
  });

  it('should call a ball near home or in foul ground a popout', () => {
    expect(likeliestOutKind(0.5, 0.02)).toBe('popout');
    expect(likeliestOutKind(0.05, 0.3)).toBe('popout');
  });
});

describe('toggleHardHit', () => {
  it('should take the tapped answer when nothing was answered', () => {
    expect(toggleHardHit(null, true)).toBe(true);
    expect(toggleHardHit(null, false)).toBe(false);
  });

  it('should clear the answer when the same button is tapped again', () => {
    expect(toggleHardHit(true, true)).toBeNull();
    expect(toggleHardHit(false, false)).toBeNull();
  });

  it('should switch to the other answer', () => {
    expect(toggleHardHit(true, false)).toBe(false);
    expect(toggleHardHit(false, true)).toBe(true);
  });
});

describe('hardHitField', () => {
  it('should write no key when unanswered', () => {
    expect(hardHitField(null)).toEqual({});
    expect(hardHitField(undefined)).toEqual({});
  });

  it('should write the answer, No included', () => {
    expect(hardHitField(true)).toEqual({ hardHit: true });
    expect(hardHitField(false)).toEqual({ hardHit: false });
  });
});

describe('hardHitAnswerFrom', () => {
  it('should read a boolean answer', () => {
    expect(hardHitAnswerFrom({ hardHit: true })).toBe(true);
    expect(hardHitAnswerFrom({ hardHit: false })).toBe(false);
  });

  it('should be null without a boolean answer', () => {
    expect(hardHitAnswerFrom({ hardHit: 'yes' })).toBeNull();
    expect(hardHitAnswerFrom({})).toBeNull();
    expect(hardHitAnswerFrom(null)).toBeNull();
    expect(hardHitAnswerFrom(undefined)).toBeNull();
  });
});

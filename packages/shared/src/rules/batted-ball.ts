/**
 * The field drawing both clients share: web's HitLocationPicker hard-codes
 * these numbers, and mobile's FieldDiagram draws from them, so a tap on
 * either lands in the same spray space.
 */
export const SPRAY_FIELD = {
  width: 240,
  height: 200,
  homeX: 120,
  homeY: 185,
  radius: 150,
} as const;

/** Where a ball in play went, and who first touched it (null: nobody, e.g. over the wall). */
export interface BattedBall {
  sprayX: number;
  sprayY: number;
  firstFielder: number | null;
}

/** A point in the field drawing's 240×200 units. */
export interface FieldPoint {
  x: number;
  y: number;
}

/** OutPayload.fieldingSequence allows at most five positions. */
export const MAX_FIELDING_SEQUENCE = 5;

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

/**
 * A point in the 240×200 field drawing → normalized spray coordinates:
 * sprayX 0 = left, 0.5 = centre, 1 = right; sprayY 0 = home plate, 1 = the
 * deep centre-field wall. Identical to web's HitLocationPicker.
 */
export function sprayFromFieldPoint(x: number, y: number): { sprayX: number; sprayY: number } {
  return {
    sprayX: clamp01((x - SPRAY_FIELD.homeX) / SPRAY_FIELD.radius + 0.5),
    sprayY: clamp01((SPRAY_FIELD.homeY - y) / SPRAY_FIELD.radius),
  };
}

/** The inverse of sprayFromFieldPoint, for drawing a recorded location. */
export function fieldPointFromSpray(sprayX: number, sprayY: number): FieldPoint {
  return {
    x: (sprayX - 0.5) * SPRAY_FIELD.radius + SPRAY_FIELD.homeX,
    y: SPRAY_FIELD.homeY - sprayY * SPRAY_FIELD.radius,
  };
}

/**
 * A fielder dropped at this point of the drawing → where the ball went, read
 * as a tap there would be; null when he was dropped outside the drawing.
 */
export function sprayFromDrop(x: number, y: number): { sprayX: number; sprayY: number } | null {
  if (x < 0 || x > SPRAY_FIELD.width || y < 0 || y > SPRAY_FIELD.height) return null;
  return sprayFromFieldPoint(x, y);
}

/**
 * Where each position stands at normal depth, in spray coordinates. Used to
 * guess the likeliest first fielder for a tap (the scorer confirms it) and to
 * draw the fielders, so the spots are spaced for circles that don't touch.
 */
export const FIELDER_SPRAY_POSITIONS: Record<number, { sprayX: number; sprayY: number }> = {
  1: { sprayX: 0.5, sprayY: 0.36 },
  2: { sprayX: 0.5, sprayY: 0.02 },
  3: { sprayX: 0.82, sprayY: 0.42 },
  4: { sprayX: 0.66, sprayY: 0.62 },
  5: { sprayX: 0.18, sprayY: 0.42 },
  6: { sprayX: 0.34, sprayY: 0.62 },
  7: { sprayX: 0.22, sprayY: 0.85 },
  8: { sprayX: 0.5, sprayY: 0.92 },
  9: { sprayX: 0.78, sprayY: 0.85 },
};

/** The position whose normal spot is closest to where the ball went. */
export function nearestFielder(sprayX: number, sprayY: number): number {
  let best = 1;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (let position = 1; position <= 9; position++) {
    const spot = FIELDER_SPRAY_POSITIONS[position];
    const distance = Math.hypot(spot.sprayX - sprayX, spot.sprayY - sprayY);
    if (distance < bestDistance) {
      best = position;
      bestDistance = distance;
    }
  }
  return best;
}

/** How close another fielder's centre may be to the ball, in circle sizes. */
const KEEP_CLEAR_OF_BALL = 0.75;
/** Nearer the ball than this (drawing units) a circle has no direction of its own. */
const UNDER_BALL_DISTANCE = 1;
/** Where a circle lying under the ball moves toward: the middle of the field. */
const FIELD_MIDDLE: FieldPoint = { x: 120, y: 120 };

/** How far apart the directions tried around the ball are. */
const TURN = Math.PI / 12;

function distanceBetween(a: FieldPoint, b: FieldPoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function isInDrawing({ x, y }: FieldPoint): boolean {
  return x >= 0 && x <= SPRAY_FIELD.width && y >= 0 && y <= SPRAY_FIELD.height;
}

/**
 * A place `clearance` from the ball for the circle whose `spot` it covers: the
 * one nearest straight away from the ball that is as far from every circle in
 * `others`, or failing that the one farthest from them.
 */
function besideBall(spot: FieldPoint, ball: FieldPoint, clearance: number, others: FieldPoint[]): FieldPoint {
  const toward = distanceBetween(spot, ball) < UNDER_BALL_DISTANCE ? FIELD_MIDDLE : spot;
  const straightAway = Math.atan2(toward.y - ball.y, toward.x - ball.x);
  let best = spot;
  let bestRoom = Number.NEGATIVE_INFINITY;
  for (let turns = 0; turns * TURN <= Math.PI; turns++) {
    for (const side of [1, -1]) {
      const angle = straightAway + side * turns * TURN;
      const place = { x: ball.x + clearance * Math.cos(angle), y: ball.y + clearance * Math.sin(angle) };
      if (!isInDrawing(place)) continue;
      const room = Math.min(...others.map((other) => distanceBetween(place, other)));
      if (room >= clearance) return place;
      if (room > bestRoom) {
        best = place;
        bestRoom = room;
      }
    }
  }
  return best;
}

/**
 * Where to draw each position's circle, `markerSize` across, in drawing units:
 * the first fielder at the ball and everyone else at their spot, moved aside if
 * the ball is on top of them, though never onto another fielder. Without a ball
 * or first fielder nobody moves.
 */
export function fielderMarkerPoints(
  ball: FieldPoint | null,
  firstFielder: number | null,
  markerSize: number,
): Record<number, FieldPoint> {
  const points: Record<number, FieldPoint> = {};
  for (let position = 1; position <= 9; position++) {
    const { sprayX, sprayY } = FIELDER_SPRAY_POSITIONS[position];
    points[position] = fieldPointFromSpray(sprayX, sprayY);
  }
  if (!ball || firstFielder === null) return points;

  points[firstFielder] = { x: ball.x, y: ball.y };
  const clearance = KEEP_CLEAR_OF_BALL * markerSize;
  const positions = Object.keys(points).map(Number);
  const covered = positions.filter(
    (position) => position !== firstFielder && distanceBetween(points[position], ball) < clearance,
  );
  const settled = positions.filter((position) => !covered.includes(position) && position !== firstFielder);
  for (const position of covered) {
    points[position] = besideBall(points[position], ball, clearance, settled.map((other) => points[other]));
    settled.push(position);
  }
  return points;
}

/** How a batted ball was caught or fielded for an out. */
export type OutKind = 'groundout' | 'flyout' | 'lineout' | 'popout';

/** Closer to home than this (spray units) is the catcher's or pitcher's ball. */
const NEAR_HOME_DEPTH = 0.15;
/** This far from home and beyond is outfield grass. */
const OUTFIELD_DEPTH = 0.7;

/**
 * The likeliest kind of out for a ball fielded at this spot: foul ground or
 * the area around home is a popout, the outfield a flyout, anything else on
 * the infield a groundout. Only a pre-selection — the scorer changes it.
 */
export function likeliestOutKind(sprayX: number, sprayY: number): OutKind {
  const sideways = Math.abs(sprayX - 0.5);
  if (sideways > sprayY) return 'popout';
  const depth = Math.hypot(sideways, sprayY);
  if (depth < NEAR_HOME_DEPTH) return 'popout';
  if (depth >= OUTFIELD_DEPTH) return 'flyout';
  return 'groundout';
}

/**
 * The throw step's "tap the next fielder". Capped at `max` (five by default),
 * and a fielder cannot throw to himself, so a double tap on the same position
 * is ignored.
 */
export function appendThrow(
  sequence: readonly number[],
  position: number,
  max: number = MAX_FIELDING_SEQUENCE,
): number[] {
  if (sequence.length >= max) return [...sequence];
  if (sequence[sequence.length - 1] === position) return [...sequence];
  return [...sequence, position];
}

/**
 * The last fielder again, for a play where he made two putouts (tags a runner,
 * then steps on the bag). Asked for outright, so a double tap can't add it.
 */
export function repeatThrow(sequence: readonly number[], max: number = MAX_FIELDING_SEQUENCE): number[] {
  if (sequence.length === 0 || sequence.length >= max) return [...sequence];
  return [...sequence, sequence[sequence.length - 1]];
}

/** The throw step's Undo. The first fielder came from the field pop-up and stays. */
export function undoThrow(sequence: readonly number[]): number[] {
  return sequence.length <= 1 ? [...sequence] : sequence.slice(0, -1);
}

/** The scorer's answer to "Hard hit ball?"; null means unanswered. */
export type HardHitAnswer = boolean | null;

/** A tap on Yes or No: tapping the chosen answer again clears it. */
export function toggleHardHit(current: HardHitAnswer, tapped: boolean): HardHitAnswer {
  return current === tapped ? null : tapped;
}

/** The payload fields for an answer. An unanswered play writes no key. */
export function hardHitField(answer: HardHitAnswer | undefined): { hardHit?: boolean } {
  return typeof answer === 'boolean' ? { hardHit: answer } : {};
}

/** The answer a recorded event's payload holds. */
export function hardHitAnswerFrom(payload: unknown): HardHitAnswer {
  const answer = (payload as { hardHit?: unknown } | null | undefined)?.hardHit;
  return typeof answer === 'boolean' ? answer : null;
}

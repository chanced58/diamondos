import { appendThrow, MAX_FIELDING_SEQUENCE, nearestFielder } from './batted-ball';

/**
 * A batted ball as the scorer builds it on the field: where it went, who
 * first touched it and the throws after. Phone and web only turn touches
 * into these calls.
 */
export interface FieldPlayState {
  location: { sprayX: number; sprayY: number } | null;
  firstFielder: number | null;
  sequence: number[];
}

export const EMPTY_FIELD_PLAY: FieldPlayState = {
  location: null,
  firstFielder: null,
  sequence: [],
};

type FieldLocation = NonNullable<FieldPlayState['location']>;

/** A fielder dragged to a spot: the ball went there and he got it. */
export function dropFielder(position: number, point: FieldLocation): FieldPlayState {
  return { location: point, firstFielder: position, sequence: [position] };
}

/** A tap on the field; `fielderApplies` is false when nobody fields it. */
export function placeBall(point: FieldLocation, fielderApplies: boolean): FieldPlayState {
  if (!fielderApplies) return { location: point, firstFielder: null, sequence: [] };
  return dropFielder(nearestFielder(point.sprayX, point.sprayY), point);
}

/**
 * A tap on a fielder, ignored until the ball is placed. 'first_fielder' picks
 * him, or clears him if he already is; 'throws' adds him to the sequence,
 * which starts from the first fielder even when it was skipped.
 */
export function pressFielder(
  play: FieldPlayState,
  position: number,
  taps: 'first_fielder' | 'throws',
  max: number = MAX_FIELDING_SEQUENCE,
): FieldPlayState {
  const { location, firstFielder, sequence } = play;
  if (!location) return play;
  if (taps === 'first_fielder' && firstFielder === position) {
    return { location, firstFielder: null, sequence: [] };
  }
  if (taps === 'first_fielder' || firstFielder === null) return dropFielder(position, location);
  const throws = sequence.length > 0 ? sequence : [firstFielder];
  return { location, firstFielder, sequence: appendThrow(throws, position, max) };
}

import { useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import {
  FIELDING_POSITION_NUMBERS,
  SPRAY_FIELD,
  fieldPointFromSpray,
  fielderMarkerPoints,
  sprayFromDrop,
  sprayFromFieldPoint,
  type FieldPlayState,
  type FieldPoint,
} from '@baseball/shared';

/** A fielder's circle, in drawing units across. */
const MARKER_SIZE = 28;
/** A pointer that never got this many screen px from where it went down was a tap. */
const DRAG_DISTANCE = 8;
const HELD_SCALE = 1.25;

type FieldLocation = NonNullable<FieldPlayState['location']>;

/**
 * The field on a ball in play: tap it, or drag a fielder, to mark where the
 * ball went, and tap fielders to pick them. The first fielder stands at the
 * ball. The phone's FieldDiagram draws the same field in the same units.
 */
export function HitLocationPicker({
  play,
  showFielders,
  locked,
  onPlaceBall,
  onDropFielder,
  onPressFielder,
  onClear,
}: {
  play: FieldPlayState;
  /** False on a home run: nobody fielded it, so there is nobody to pick. */
  showFielders: boolean;
  /** True on a question asked after the throws: the field shows the play but takes no input. */
  locked: boolean;
  onPlaceBall: (point: FieldLocation) => void;
  /** A fielder dragged to a spot in the drawing; a drop outside it reports nothing. */
  onDropFielder: (position: number, point: FieldLocation) => void;
  onPressFielder: (position: number) => void;
  onClear: (() => void) | null;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  // A press on a circle is handled by its pointer events; the click that
  // follows must not also place the ball, whichever element it lands on.
  const pressedOnFielder = useRef(false);
  const [held, setHeld] = useState<{ position: number; at: FieldPoint } | null>(null);
  // The play moved on under a held circle: put it back.
  if (held && (locked || !showFielders)) setHeld(null);

  const { location, firstFielder, sequence } = play;
  const ball = location ? fieldPointFromSpray(location.sprayX, location.sprayY) : null;
  const points = showFielders ? fielderMarkerPoints(ball, firstFielder, MARKER_SIZE) : null;
  const ballIsFielded = showFielders && firstFielder !== null;

  function markerLook(position: number) {
    return {
      label: FIELDING_POSITION_NUMBERS[position - 1].abbr,
      inPlay: position === firstFielder || sequence.includes(position),
      isFirstFielder: position === firstFielder,
    };
  }

  /** A distance on the screen → in drawing units. */
  function toDrawing(dx: number, dy: number): FieldPoint {
    const { width, height } = svgRef.current!.getBoundingClientRect();
    return { x: (dx / width) * SPRAY_FIELD.width, y: (dy / height) * SPRAY_FIELD.height };
  }

  function handlePointerDown(e: PointerEvent<SVGSVGElement>) {
    pressedOnFielder.current = (e.target as Element).closest('[role="button"]') !== null;
  }

  function handleClick(e: MouseEvent<SVGSVGElement>) {
    const alreadyHandled = pressedOnFielder.current;
    pressedOnFielder.current = false;
    if (alreadyHandled || locked) return;
    // A screen reader clicks a circle without any pointer events.
    const fielder = (e.target as Element).closest('[data-position]');
    if (fielder) {
      onPressFielder(Number(fielder.getAttribute('data-position')));
      return;
    }
    const { left, top } = e.currentTarget.getBoundingClientRect();
    const { x, y } = toDrawing(e.clientX - left, e.clientY - top);
    onPlaceBall(sprayFromFieldPoint(x, y));
  }

  function handleDrop(position: number, { x, y }: FieldPoint) {
    const point = sprayFromDrop(x, y);
    if (point) onDropFielder(position, point);
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-2">
        <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide">Ball location</p>
        {location && onClear && (
          <button type="button" onClick={onClear} className="text-xs text-gray-400 hover:text-gray-600">
            Clear
          </button>
        )}
      </div>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${SPRAY_FIELD.width} ${SPRAY_FIELD.height}`}
        className={`w-full rounded-lg border border-gray-200 select-none ${locked ? '' : 'cursor-crosshair'}`}
        onPointerDown={handlePointerDown}
        onClick={handleClick}
      >
        {/* Sky/background */}
        <rect width="240" height="200" fill="#e0f2fe" />

        {/* Fair territory — light green */}
        <path d="M 120 185 L 14 79 A 150 150 0 0 1 226 79 Z" fill="#86efac" />

        {/* Infield dirt circle */}
        <circle cx="120" cy="132" r="52" fill="#d4a76a" />

        {/* Diamond (grass cutout inside dirt) */}
        <polygon points="120,185 165,140 120,95 75,140" fill="#a3c97c" stroke="none" />

        {/* Diamond outline */}
        <polygon
          points="120,185 165,140 120,95 75,140"
          fill="none"
          stroke="#374151"
          strokeWidth="1.5"
        />

        {/* Outfield wall */}
        <path d="M 14 79 A 150 150 0 0 1 226 79" stroke="#374151" strokeWidth="2.5" fill="none" />

        {/* Foul lines */}
        <line x1="120" y1="185" x2="14" y2="79" stroke="#6b7280" strokeWidth="1" strokeDasharray="5 3" />
        <line x1="120" y1="185" x2="226" y2="79" stroke="#6b7280" strokeWidth="1" strokeDasharray="5 3" />

        {/* Pitcher's mound */}
        <circle cx="120" cy="131" r="7" fill="#c8956c" stroke="#92644e" strokeWidth="1.5" />

        {/* Bases (rotated squares at each corner) */}
        <rect x="159" y="134" width="12" height="12" fill="white" stroke="#374151" strokeWidth="1.5"
          transform="rotate(45, 165, 140)" />
        <rect x="114" y="89" width="12" height="12" fill="white" stroke="#374151" strokeWidth="1.5"
          transform="rotate(45, 120, 95)" />
        <rect x="69" y="134" width="12" height="12" fill="white" stroke="#374151" strokeWidth="1.5"
          transform="rotate(45, 75, 140)" />

        {/* Home plate */}
        <polygon
          points="120,196 130,188 127,178 113,178 110,188"
          fill="white"
          stroke="#374151"
          strokeWidth="1.5"
        />

        {/* Zone boundary arcs — dashed lines dividing infield / short OF / deep OF */}
        {/* Infield/Short-OF boundary at d=65 from home plate */}
        <path d="M 74 139 A 65 65 0 0 1 166 139" stroke="#9ca3af" strokeWidth="1" strokeDasharray="4 3" fill="none" />
        {/* Short-OF/Deep-OF boundary at d=110 from home plate */}
        <path d="M 42 107 A 110 110 0 0 1 198 107" stroke="#9ca3af" strokeWidth="1" strokeDasharray="4 3" fill="none" />

        <text x="120" y="32" textAnchor="middle" fontSize="8" fontWeight="600" fill="#0284c7" fontFamily="sans-serif">HR</text>

        {/* A first fielder stands on the ball, and his red ring marks it. */}
        {ball && !ballIsFielded && (
          <g data-testid="ball-dot">
            <circle cx={ball.x} cy={ball.y} r="11" fill="#ef4444" opacity="0.25" />
            <circle cx={ball.x} cy={ball.y} r="5" fill="#ef4444" opacity="0.9" />
            <circle cx={ball.x} cy={ball.y} r="2" fill="white" />
          </g>
        )}

        {points &&
          FIELDING_POSITION_NUMBERS.map(({ number }) => (
            <FielderMarker
              key={number}
              position={number}
              {...markerLook(number)}
              center={points[number]}
              heldAt={held?.position === number ? held.at : null}
              locked={locked}
              toDrawing={toDrawing}
              onHold={(at) => setHeld(at && { position: number, at })}
              onPress={() => onPressFielder(number)}
              onDrop={(at) => handleDrop(number, at)}
            />
          ))}

        {/* SVG paints in document order and moving the held circle would lose
            its pointer, so a copy of it is painted on top of the others. */}
        {points && held && (
          <g transform={`translate(${held.at.x} ${held.at.y}) scale(${HELD_SCALE})`} pointerEvents="none" aria-hidden>
            <MarkerFace {...markerLook(held.position)} />
          </g>
        )}
      </svg>
    </div>
  );
}

interface Hold {
  pointerId: number;
  startX: number;
  startY: number;
  /** Where the circle was drawn when the pointer took hold of it. */
  from: FieldPoint;
  to: FieldPoint;
  farthest: number;
}

/** One fielder's circle: tap it, or drag it to the ball. Points are its centre. */
function FielderMarker({
  position,
  label,
  center,
  heldAt,
  inPlay,
  isFirstFielder,
  locked,
  toDrawing,
  onHold,
  onPress,
  onDrop,
}: {
  position: number;
  label: string;
  center: FieldPoint;
  heldAt: FieldPoint | null;
  inPlay: boolean;
  isFirstFielder: boolean;
  locked: boolean;
  toDrawing: (dx: number, dy: number) => FieldPoint;
  onHold: (at: FieldPoint | null) => void;
  onPress: () => void;
  onDrop: (point: FieldPoint) => void;
}) {
  const hold = useRef<Hold | null>(null);

  function take(e: PointerEvent<SVGGElement>) {
    if (locked || hold.current || e.button !== 0) return;
    // Moves keep coming here even when the pointer leaves the circle.
    e.currentTarget.setPointerCapture(e.pointerId);
    hold.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      from: center,
      to: center,
      farthest: 0,
    };
    onHold(center);
  }

  function follow(e: PointerEvent<SVGGElement>) {
    const held = hold.current;
    if (locked || !held || held.pointerId !== e.pointerId) return;
    const dx = e.clientX - held.startX;
    const dy = e.clientY - held.startY;
    const moved = toDrawing(dx, dy);
    held.to = { x: held.from.x + moved.x, y: held.from.y + moved.y };
    held.farthest = Math.max(held.farthest, Math.hypot(dx, dy));
    onHold(held.to);
  }

  function letGo(e: PointerEvent<SVGGElement>) {
    if (hold.current?.pointerId !== e.pointerId) return;
    hold.current = null;
    onHold(null);
  }

  function release(e: PointerEvent<SVGGElement>) {
    follow(e);
    const held = hold.current;
    if (!held || held.pointerId !== e.pointerId) return;
    letGo(e);
    if (locked) return;
    if (held.farthest < DRAG_DISTANCE) onPress();
    else onDrop(held.to);
  }

  function handleKeyDown(e: KeyboardEvent<SVGGElement>) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault(); // Space would scroll the page.
    if (!locked) onPress();
  }

  const { x, y } = heldAt ?? center;

  return (
    <g
      role="button"
      tabIndex={0}
      aria-label={label}
      aria-pressed={inPlay}
      aria-disabled={locked}
      data-position={position}
      transform={`translate(${x} ${y})`}
      opacity={heldAt ? 0 : 1}
      className={locked ? undefined : heldAt ? 'cursor-grabbing' : 'cursor-grab'}
      // Only a finger on a circle is a drag; anywhere else it scrolls the page.
      style={{ touchAction: locked ? undefined : 'none' }}
      onPointerDown={take}
      onPointerMove={follow}
      onPointerUp={release}
      onPointerCancel={letGo}
      onKeyDown={handleKeyDown}
    >
      <MarkerFace label={label} inPlay={inPlay} isFirstFielder={isFirstFielder} />
    </g>
  );
}

/** The circle itself, centred on 0,0. Same colors as the phone's. */
function MarkerFace({
  label,
  inPlay,
  isFirstFielder,
}: {
  label: string;
  inPlay: boolean;
  isFirstFielder: boolean;
}) {
  const ring = isFirstFielder ? 2.1 : 1.4;
  return (
    <>
      <circle
        r={(MARKER_SIZE - ring) / 2}
        fill={inPlay ? '#1d4ed8' : 'rgba(255,255,255,0.9)'}
        // The first fielder has the ball: its red marks him.
        stroke={isFirstFielder ? '#ef4444' : inPlay ? '#1e3a8a' : '#475569'}
        strokeWidth={ring}
      />
      <text
        textAnchor="middle"
        dominantBaseline="central"
        fontSize="9"
        fontWeight="700"
        fontFamily="sans-serif"
        fill={inPlay ? '#ffffff' : '#0f172a'}
      >
        {label}
      </text>
    </>
  );
}

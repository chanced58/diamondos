import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import {
  FIELDER_SPRAY_POSITIONS,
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
/** A browser fires a press's click within this many ms of its end. */
const CLICK_FOLLOWS_WITHIN = 1000;

type FieldLocation = NonNullable<FieldPlayState['location']>;

/** The one circle being held. Points are its centre. */
interface Hold {
  position: number;
  pointerId: number;
  startX: number;
  startY: number;
  /** Where the circle was drawn when the pointer took hold of it. */
  from: FieldPoint;
  to: FieldPoint;
  farthest: number;
}

/** A screen reader's click, made without a pointer. */
function isVirtualClick(e: MouseEvent): boolean {
  return e.detail === 0 && !(e.nativeEvent as { pointerType?: string }).pointerType;
}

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
  const hold = useRef<Hold | null>(null);
  const [held, setHeld] = useState<{ position: number; at: FieldPoint } | null>(null);
  // A press on a circle, or by a second finger during a hold, is not a tap on
  // the field: the click that may follow it is ignored.
  const ignoresClick = useRef(false);
  const pressEndedAt = useRef(0);

  // The play moved on under a held circle: put it back.
  useEffect(() => {
    if (!locked && showFielders) return;
    hold.current = null;
    setHeld(null);
  }, [locked, showFielders]);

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
    const circle = (e.target as Element).closest('[data-position]');
    ignoresClick.current = circle !== null || hold.current !== null;
    e.currentTarget.querySelector<SVGGElement>('[data-position]:focus')?.blur();
    if (!circle || !points || locked || hold.current || e.button !== 0) return;
    // Moves keep coming here even when the pointer leaves the circle.
    circle.setPointerCapture(e.pointerId);
    const position = Number(circle.getAttribute('data-position'));
    const from = points[position];
    hold.current = {
      position,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      from,
      to: from,
      farthest: 0,
    };
    setHeld({ position, at: from });
  }

  function handlePointerMove(e: PointerEvent<SVGSVGElement>) {
    const current = hold.current;
    if (current?.pointerId !== e.pointerId) return;
    const dx = e.clientX - current.startX;
    const dy = e.clientY - current.startY;
    const moved = toDrawing(dx, dy);
    current.to = { x: current.from.x + moved.x, y: current.from.y + moved.y };
    current.farthest = Math.max(current.farthest, Math.hypot(dx, dy));
    setHeld({ position: current.position, at: current.to });
  }

  /** Ends the pointer's hold and returns it, or null when it held nothing. */
  function letGo(e: PointerEvent<SVGSVGElement>): Hold | null {
    pressEndedAt.current = e.timeStamp;
    const current = hold.current;
    if (current?.pointerId !== e.pointerId) return null;
    hold.current = null;
    setHeld(null);
    return current;
  }

  function handlePointerUp(e: PointerEvent<SVGSVGElement>) {
    handlePointerMove(e);
    const released = letGo(e);
    if (!released) return;
    if (released.farthest < DRAG_DISTANCE) onPressFielder(released.position);
    else handleDrop(released.position, released.to);
  }

  function handleClick(e: MouseEvent<SVGSVGElement>) {
    const followsPress =
      ignoresClick.current && !isVirtualClick(e) && e.timeStamp - pressEndedAt.current < CLICK_FOLLOWS_WITHIN;
    if (locked || hold.current || followsPress) return;
    // A screen reader clicks a circle without any pointer events.
    const fielder = (e.target as Element).closest('[data-position]');
    if (fielder) {
      activateFielder(Number(fielder.getAttribute('data-position')));
      return;
    }
    const { left, top } = e.currentTarget.getBoundingClientRect();
    const { x, y } = toDrawing(e.clientX - left, e.clientY - top);
    onPlaceBall(sprayFromFieldPoint(x, y));
  }

  /**
   * A circle activated with no pointer: a screen reader's click or a key. It
   * can't be dragged that way, so with no ball yet the play starts at his spot.
   */
  function activateFielder(position: number) {
    if (location) onPressFielder(position);
    else onDropFielder(position, FIELDER_SPRAY_POSITIONS[position]);
  }

  function handleDrop(position: number, { x, y }: FieldPoint) {
    const point = sprayFromDrop(x, y);
    if (point) onDropFielder(position, point);
  }

  return (
    <div className="mx-auto w-full max-w-lg">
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
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={letGo}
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
          FIELDING_POSITION_NUMBERS.map(({ number, label }) => (
            <FielderMarker
              key={number}
              position={number}
              name={label}
              {...markerLook(number)}
              center={points[number]}
              heldAt={held?.position === number ? held.at : null}
              locked={locked}
              onActivate={() => activateFielder(number)}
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

/** One fielder's circle. Its pointer events are handled by the field around it. */
function FielderMarker({
  position,
  name,
  label,
  center,
  heldAt,
  inPlay,
  isFirstFielder,
  locked,
  onActivate,
}: {
  position: number;
  /** The full position name, for screen readers. */
  name: string;
  /** The letters drawn in the circle. */
  label: string;
  center: FieldPoint;
  heldAt: FieldPoint | null;
  inPlay: boolean;
  isFirstFielder: boolean;
  locked: boolean;
  /** Activated from the keyboard. */
  onActivate: () => void;
}) {
  function handleKeyDown(e: KeyboardEvent<SVGGElement>) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault(); // Space would scroll the page.
    if (!locked) onActivate();
  }

  const { x, y } = heldAt ?? center;

  return (
    <g
      role="button"
      tabIndex={0}
      aria-label={name}
      aria-pressed={inPlay}
      aria-disabled={locked}
      data-position={position}
      transform={`translate(${x} ${y})`}
      opacity={heldAt ? 0 : 1}
      className={`group outline-none ${locked ? '' : heldAt ? 'cursor-grabbing' : 'cursor-grab'}`}
      // Only a finger on a circle is a drag; anywhere else it scrolls the page.
      style={{ touchAction: locked ? undefined : 'none' }}
      // A pointer gives no focus: Chrome would show it as keyboard focus.
      onMouseDown={(e) => e.preventDefault()}
      onKeyDown={handleKeyDown}
    >
      <circle
        r={MARKER_SIZE / 2 + 2.5}
        fill="none"
        stroke="#0f172a"
        strokeWidth="2"
        pointerEvents="none"
        className="opacity-0 group-focus-visible:opacity-100"
      />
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

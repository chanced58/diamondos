import { useState } from 'react';
import {
  View,
  Pressable,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from 'react-native';
import Svg, { Circle, Line, Path, Polygon, Rect } from 'react-native-svg';
import {
  FIELDER_SPRAY_POSITIONS,
  FIELDING_POSITION_NUMBERS,
  SPRAY_FIELD,
  fieldPointFromSpray,
  fielderMarkerPoints,
  sprayFromDrop,
  sprayFromFieldPoint,
  type FieldPoint,
} from '@baseball/shared';
import { FielderMarker, MARKER_SIZE } from './FielderMarker';

/**
 * The field web's HitLocationPicker draws, in the same 240×200 drawing space,
 * so a location tapped here is the same sprayX / sprayY web would record.
 *
 * The drawing never takes touches itself: a Pressable over it turns a tap into
 * a point in the drawing (scaled from the measured size), and the fielder
 * markers sit above that with touches of their own, so tapping or dragging one
 * never also places the ball. The first fielder stands at the ball.
 */
export function FieldDiagram({
  location,
  firstFielder,
  playFielders,
  showFielders = true,
  onPlaceBall,
  onDropFielder,
  onPressFielder,
  onDragActiveChange,
}: {
  location: { sprayX: number; sprayY: number } | null;
  firstFielder: number | null;
  /** Everyone in the play so far, filled in blue. */
  playFielders: number[];
  /** False on a home run: nobody fielded it, so there is nobody to pick. */
  showFielders?: boolean;
  onPlaceBall: (point: { sprayX: number; sprayY: number }) => void;
  /** A fielder dragged to a spot in the drawing; a drop outside it reports nothing. */
  onDropFielder: (position: number, point: { sprayX: number; sprayY: number }) => void;
  onPressFielder: (position: number) => void;
  /** True while a circle is held: whatever scrolls around the field must stay still. */
  onDragActiveChange: (active: boolean) => void;
}) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const measured = size.width > 0 && size.height > 0;

  function handleLayout(event: LayoutChangeEvent) {
    const { width, height } = event.nativeEvent.layout;
    setSize({ width, height });
  }

  function toDrawing({ x, y }: FieldPoint): FieldPoint {
    return { x: (x / size.width) * SPRAY_FIELD.width, y: (y / size.height) * SPRAY_FIELD.height };
  }

  function handlePress(event: GestureResponderEvent) {
    if (!measured) return;
    const { locationX, locationY } = event.nativeEvent;
    const { x, y } = toDrawing({ x: locationX, y: locationY });
    onPlaceBall(sprayFromFieldPoint(x, y));
  }

  function handleDrop(position: number, center: FieldPoint) {
    const { x, y } = toDrawing(center);
    const point = sprayFromDrop(x, y);
    if (point) onDropFielder(position, point);
  }

  /** A circle that can't be dragged: with no ball yet, the play starts at his spot. */
  function handleActivate(position: number) {
    if (location) onPressFielder(position);
    else onDropFielder(position, FIELDER_SPRAY_POSITIONS[position]);
  }

  const ball = location ? fieldPointFromSpray(location.sprayX, location.sprayY) : null;
  const markerPoints =
    showFielders && measured
      ? fielderMarkerPoints(ball, firstFielder, (MARKER_SIZE * SPRAY_FIELD.width) / size.width)
      : null;

  return (
    <View
      testID="field-diagram-frame"
      style={{ width: '100%', aspectRatio: SPRAY_FIELD.width / SPRAY_FIELD.height }}
      onLayout={handleLayout}
    >
      <Pressable
        testID="field-diagram"
        style={{ position: 'absolute', left: 0, top: 0, right: 0, bottom: 0 }}
        onPress={handlePress}
      >
        <Svg
          width="100%"
          height="100%"
          viewBox={`0 0 ${SPRAY_FIELD.width} ${SPRAY_FIELD.height}`}
          pointerEvents="none"
        >
          <Rect x={0} y={0} width={240} height={200} fill="#e0f2fe" />
          <Path d="M 120 185 L 14 79 A 150 150 0 0 1 226 79 Z" fill="#86efac" />
          <Circle cx={120} cy={132} r={52} fill="#d4a76a" />
          <Polygon points="120,185 165,140 120,95 75,140" fill="#a3c97c" />
          <Polygon points="120,185 165,140 120,95 75,140" fill="none" stroke="#374151" strokeWidth={1.5} />
          <Path d="M 14 79 A 150 150 0 0 1 226 79" stroke="#374151" strokeWidth={2.5} fill="none" />
          <Line x1={120} y1={185} x2={14} y2={79} stroke="#6b7280" strokeWidth={1} strokeDasharray="5 3" />
          <Line x1={120} y1={185} x2={226} y2={79} stroke="#6b7280" strokeWidth={1} strokeDasharray="5 3" />
          <Circle cx={120} cy={131} r={7} fill="#c8956c" stroke="#92644e" strokeWidth={1.5} />
          <Polygon points="165,134 171,140 165,146 159,140" fill="white" stroke="#374151" strokeWidth={1.5} />
          <Polygon points="120,89 126,95 120,101 114,95" fill="white" stroke="#374151" strokeWidth={1.5} />
          <Polygon points="75,134 81,140 75,146 69,140" fill="white" stroke="#374151" strokeWidth={1.5} />
          <Polygon points="120,196 130,188 127,178 113,178 110,188" fill="white" stroke="#374151" strokeWidth={1.5} />
          {/* A first fielder stands on the ball, and his red ring marks it. */}
          {ball && firstFielder === null && (
            <>
              <Circle cx={ball.x} cy={ball.y} r={11} fill="#ef4444" opacity={0.25} />
              <Circle testID="ball-dot" cx={ball.x} cy={ball.y} r={5} fill="#ef4444" />
              <Circle cx={ball.x} cy={ball.y} r={2} fill="white" />
            </>
          )}
        </Svg>
      </Pressable>

      {markerPoints &&
        FIELDING_POSITION_NUMBERS.map(({ number, label, abbr }) => (
          <FielderMarker
            key={number}
            position={number}
            name={label}
            label={abbr}
            center={{
              x: (markerPoints[number].x / SPRAY_FIELD.width) * size.width,
              y: (markerPoints[number].y / SPRAY_FIELD.height) * size.height,
            }}
            inPlay={playFielders.includes(number)}
            isFirstFielder={firstFielder === number}
            onPress={() => onPressFielder(number)}
            onActivate={() => handleActivate(number)}
            onDrop={(center) => handleDrop(number, center)}
            onDragActiveChange={onDragActiveChange}
          />
        ))}
    </View>
  );
}

import { useEffect, useRef, useState } from 'react';
import { View, Text, type GestureResponderEvent } from 'react-native';
import type { FieldPoint } from '@baseball/shared';

/** Fielder markers are touch targets thumbed in a dugout — 40pt, not a dot. */
export const MARKER_SIZE = 40;

/** A finger that never got this far from where it went down was a tap. */
const DRAG_DISTANCE = 8;

interface Hold {
  identifier: string | undefined;
  startX: number;
  startY: number;
  /** Where the circle was drawn when the finger took hold of it. */
  from: FieldPoint;
  to: FieldPoint;
  farthest: number;
}

/**
 * One fielder's circle: tap it, or drag it to the ball. Points are the
 * circle's centre, in points on the field as it is laid out.
 *
 * Uses the responder props themselves, so the circle keeps the touch once it
 * has it: the sheet around it scrolls and would otherwise take the drag.
 */
export function FielderMarker({
  position,
  name,
  label,
  center,
  inPlay,
  isFirstFielder,
  onPress,
  onActivate,
  onDrop,
  onDragActiveChange,
}: {
  position: number;
  /** The full position name, for screen readers. */
  name: string;
  /** The letters drawn in the circle. */
  label: string;
  center: FieldPoint;
  inPlay: boolean;
  isFirstFielder: boolean;
  onPress: () => void;
  /** Activated by a screen reader, which can't drag the circle. */
  onActivate: () => void;
  onDrop: (point: FieldPoint) => void;
  onDragActiveChange: (active: boolean) => void;
}) {
  const hold = useRef<Hold | null>(null);
  const [heldAt, setHeldAt] = useState<FieldPoint | null>(null);

  const reportDragActive = useRef(onDragActiveChange);
  useEffect(() => {
    reportDragActive.current = onDragActiveChange;
  });
  // A circle that goes away while held gets no release.
  useEffect(
    () => () => {
      if (hold.current) reportDragActive.current(false);
    },
    [],
  );

  function grant({ nativeEvent }: GestureResponderEvent) {
    hold.current = {
      identifier: nativeEvent.identifier,
      startX: nativeEvent.pageX,
      startY: nativeEvent.pageY,
      from: center,
      to: center,
      farthest: 0,
    };
    setHeldAt(center);
    onDragActiveChange(true);
    // Keeps Android's native scroll view from taking the touch.
    return true;
  }

  function follow({ nativeEvent }: GestureResponderEvent) {
    const held = hold.current;
    if (!held) return;
    // With two fingers down the event may be about the other one.
    const touch = [nativeEvent, ...(nativeEvent.changedTouches ?? [])].find(
      ({ identifier }) => identifier === held.identifier,
    );
    if (!touch) return;
    const dx = touch.pageX - held.startX;
    const dy = touch.pageY - held.startY;
    held.to = { x: held.from.x + dx, y: held.from.y + dy };
    held.farthest = Math.max(held.farthest, Math.hypot(dx, dy));
    setHeldAt(held.to);
  }

  function letGo() {
    hold.current = null;
    setHeldAt(null);
    onDragActiveChange(false);
  }

  function release(event: GestureResponderEvent) {
    follow(event);
    const held = hold.current;
    letGo();
    if (!held) return;
    if (held.farthest < DRAG_DISTANCE) onPress();
    else onDrop(held.to);
  }

  const { x, y } = heldAt ?? center;

  return (
    <View
      testID={`fielder-marker-${position}`}
      accessible
      accessibilityRole="button"
      accessibilityLabel={name}
      accessibilityState={{ selected: inPlay }}
      // A screen reader's double-tap: iOS sends the tap, Android only the action.
      onAccessibilityTap={onActivate}
      accessibilityActions={[{ name: 'activate', label: 'Select fielder' }]}
      onAccessibilityAction={({ nativeEvent }) => {
        if (nativeEvent.actionName === 'activate') onActivate();
      }}
      onStartShouldSetResponder={() => true}
      onResponderGrant={grant}
      onResponderMove={follow}
      onResponderRelease={release}
      onResponderTerminate={letGo}
      onResponderTerminationRequest={() => false}
      style={{
        position: 'absolute',
        left: x - MARKER_SIZE / 2,
        top: y - MARKER_SIZE / 2,
        width: MARKER_SIZE,
        height: MARKER_SIZE,
        borderRadius: MARKER_SIZE / 2,
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: heldAt ? 1 : 0,
        transform: [{ scale: heldAt ? 1.25 : 1 }],
        backgroundColor: inPlay ? '#1d4ed8' : 'rgba(255,255,255,0.9)',
        // The first fielder has the ball: its red marks him.
        borderWidth: isFirstFielder ? 3 : 2,
        borderColor: isFirstFielder ? '#ef4444' : inPlay ? '#1e3a8a' : '#475569',
      }}
    >
      {/* The circle can't grow with the system's text size, so its letters don't. */}
      <Text
        allowFontScaling={false}
        className="text-score-12px"
        style={{ fontWeight: '700', color: inPlay ? '#ffffff' : '#0f172a' }}
      >
        {label}
      </Text>
    </View>
  );
}

import { useEffect, useRef, useState, type ReactElement } from 'react';
import { AccessibilityInfo, ScrollView, TouchableOpacity, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { nextSlideIndex, SLIDESHOW_INTERVAL_MS } from '@baseball/shared';

/** Whether the device asks for reduced motion, following changes. */
function useReduceMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    let active = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((value) => {
        if (active) setReduced(value);
      })
      .catch(() => undefined);
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced);
    return () => {
      active = false;
      subscription?.remove();
    };
  }, []);
  return reduced;
}

/**
 * League home slideshow: one item per page of a horizontal paging scroll,
 * moving on every few seconds and wrapping. Pauses while touched; never moves
 * by itself when the device asks for reduced motion (swiping and the dots
 * still work). One item shows on its own, with no dots or timer.
 */
export function PromoCarousel({
  label,
  count,
  renderItem,
}: {
  label: string;
  count: number;
  renderItem: (index: number) => ReactElement;
}) {
  const [index, setIndex] = useState(0);
  const [width, setWidth] = useState(0);
  const [touched, setTouched] = useState(false);
  const reduceMotion = useReduceMotion();
  const scroller = useRef<ScrollView>(null);
  // A refresh can shrink the list under the selected item: keep a valid one selected.
  const current = Math.min(index, Math.max(count - 1, 0));

  useEffect(() => {
    if (count <= 1 || touched || reduceMotion) return;
    const timer = setTimeout(() => setIndex(nextSlideIndex(current, count, 1)), SLIDESHOW_INTERVAL_MS);
    return () => clearTimeout(timer);
  }, [current, count, touched, reduceMotion]);

  useEffect(() => {
    if (width > 0) scroller.current?.scrollTo({ x: current * width, animated: !reduceMotion });
  }, [current, width, reduceMotion]);

  if (count <= 1) return count === 1 ? renderItem(0) : null;

  const onSwiped = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    setTouched(false);
    if (width > 0) setIndex(Math.round(event.nativeEvent.contentOffset.x / width));
  };

  return (
    <View
      accessibilityLabel={label}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      onTouchStart={() => setTouched(true)}
      onTouchEnd={() => setTouched(false)}
      // The page's vertical scroll can take the gesture over: that ends the touch too.
      onTouchCancel={() => setTouched(false)}
    >
      <ScrollView
        ref={scroller}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={onSwiped}
      >
        {Array.from({ length: count }, (_, i) => (
          <View key={i} style={width > 0 ? { width } : undefined}>
            {renderItem(i)}
          </View>
        ))}
      </ScrollView>
      <View className="flex-row justify-center mt-2" style={{ gap: 6 }}>
        {Array.from({ length: count }, (_, i) => (
          <TouchableOpacity
            key={i}
            accessibilityRole="button"
            accessibilityLabel={`Show item ${i + 1} of ${count}`}
            accessibilityState={{ selected: i === current }}
            hitSlop={8}
            onPress={() => setIndex(i)}
            className={`h-2 w-2 rounded-full ${i === current ? 'bg-gray-700' : 'bg-gray-300'}`}
          />
        ))}
      </View>
    </View>
  );
}

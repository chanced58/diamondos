import type { JSX } from 'react';
import { View } from 'react-native';

/** Marks something unread. Decorative: its row or chip says so in its label. */
export function UnreadDot({ className = '' }: { className?: string }): JSX.Element {
  return <View testID="unread-dot" className={`w-2.5 h-2.5 rounded-full bg-red-500 ${className}`} />;
}

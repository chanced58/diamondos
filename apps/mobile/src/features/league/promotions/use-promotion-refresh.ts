import { useEffect, useRef, useState } from 'react';
import { promotionRefreshDelay } from '@baseball/shared';

/**
 * Refetches the league home just after an announcement or sponsor ad next
 * starts or ends (`promotionsChangeAt` from the response), so a screen left
 * open drops an ad whose term ended and shows one whose term began. Waits at
 * most a day, then checks again.
 */
export function usePromotionRefresh(changeAt: string | undefined, refetch: () => unknown): void {
  const refetchRef = useRef(refetch);
  refetchRef.current = refetch;
  /** Bumped after each refetch, so the wait starts again even if `changeAt` comes back unchanged. */
  const [round, setRound] = useState(0);

  useEffect(() => {
    const delay = promotionRefreshDelay(changeAt, new Date());
    if (delay === null) return;
    const timer = setTimeout(() => {
      void refetchRef.current();
      setRound((value) => value + 1);
    }, delay);
    return () => clearTimeout(timer);
  }, [changeAt, round]);
}

'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { promotionRefreshDelay } from '@baseball/shared';

/**
 * Reloads the league page just after an announcement or sponsor ad next
 * starts or ends (`changeAt`), so a page left open drops an ad whose term
 * ended and shows one whose term began. Waits at most a day, then checks
 * again. Renders nothing.
 */
export function PromotionRefresh({ changeAt }: { changeAt: string | null }): null {
  const router = useRouter();
  /** Bumped after each reload, so the wait starts again even if `changeAt` comes back unchanged. */
  const [round, setRound] = useState(0);

  useEffect(() => {
    const delay = promotionRefreshDelay(changeAt, new Date());
    if (delay === null) return;
    const timer = setTimeout(() => {
      router.refresh();
      setRound((value) => value + 1);
    }, delay);
    return () => clearTimeout(timer);
  }, [changeAt, round, router]);

  return null;
}

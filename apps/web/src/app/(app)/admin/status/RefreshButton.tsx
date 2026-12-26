'use client';

import { useTransition, type JSX } from 'react';
import { useRouter } from 'next/navigation';

export function RefreshButton(): JSX.Element {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  return (
    <button
      type="button"
      disabled={isPending}
      onClick={() => startTransition(() => router.refresh())}
      className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-50 disabled:opacity-60"
    >
      {isPending ? 'Refreshing…' : 'Refresh'}
    </button>
  );
}

'use client';

import type { JSX } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { GENERIC_ERROR } from './ui';

export const UNDO_WINDOW_MS = 6000;

interface Offer {
  label: string;
  restore: () => Promise<string | null>;
}

/** An inline "Deleted. Undo" offer that goes away after 6 seconds. `restore` returns an error message or null. */
export function useUndo() {
  const [offer, setOffer] = useState<Offer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clear = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setOffer(null);
  }, []);

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const offerUndo = useCallback((next: Offer) => {
    if (timer.current) clearTimeout(timer.current);
    setError(null);
    setOffer(next);
    timer.current = setTimeout(clear, UNDO_WINDOW_MS);
  }, [clear]);

  const undo = useCallback(async () => {
    if (!offer) return;
    const { restore } = offer;
    clear();
    try {
      const message = await restore();
      if (message) setError(message);
    } catch {
      setError(GENERIC_ERROR);
    }
  }, [offer, clear]);

  const notice: JSX.Element | null = offer ? (
    <p role="status" className="text-sm text-gray-600 flex items-center gap-2">
      {offer.label}
      <button type="button" onClick={undo} className="font-medium text-brand-600 hover:underline">Undo</button>
    </p>
  ) : error ? (
    <p role="alert" className="text-sm text-red-600">{error}</p>
  ) : null;

  return { offerUndo, notice };
}

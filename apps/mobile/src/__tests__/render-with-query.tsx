import type { ReactElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, type RenderResult } from '@testing-library/react-native';

/**
 * Renders a screen inside a fresh React Query client with retries off, so a
 * failing query surfaces on the first try instead of after backoff delays.
 * gcTime Infinity schedules no cache-removal timer: with the 5-minute default,
 * a finished query or mutation keeps Jest running for 5 minutes after the tests.
 */
// The explicit return type keeps declaration emit from naming @types/react by
// its pnpm store path (TS2742), which fails wherever two versions are installed.
export function renderWithQuery(ui: ReactElement): RenderResult & { client: QueryClient } {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } },
  });
  return { client, ...render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>) };
}

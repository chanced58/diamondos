import type { ServiceResult } from '@/lib/services/result';

export const BUTTON =
  'text-sm font-medium px-3 py-1.5 rounded-md border border-gray-300 bg-white text-gray-700 hover:bg-gray-50 disabled:opacity-50';
export const PRIMARY_BUTTON =
  'text-sm font-medium px-3 py-1.5 rounded-md bg-brand-600 text-white hover:bg-brand-700 disabled:opacity-50';
export const LINK_BUTTON = 'text-xs font-medium text-gray-500 hover:text-gray-800 hover:underline disabled:opacity-50';
export const FIELD =
  'w-full text-sm rounded-md border border-gray-300 bg-white text-gray-900 px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-brand-500';
export const CARD = 'bg-white border border-gray-200 rounded-xl p-4';

export const GENERIC_ERROR = 'Something went wrong. Try again.';

/** The message to show for a failed service result, or null when it succeeded. */
export function errorOf(result: ServiceResult<unknown>): string | null {
  return result.ok ? null : result.error;
}

/** Runs a server action and turns a thrown error into a message, so the UI never stays stuck. */
export async function attempt(action: () => Promise<ServiceResult<unknown>>): Promise<string | null> {
  try {
    return errorOf(await action());
  } catch {
    return GENERIC_ERROR;
  }
}

export const STATUS_LABELS = { active: 'Active', achieved: 'Achieved', dropped: 'Dropped' } as const;

'use client';

import { useState } from 'react';
import type { JSX } from 'react';

const FAILED = 'The download failed. Check your connection and try again.';

/** The message in an export route's `{ error }` body, else a general one. */
async function errorMessageOf(response: Response): Promise<string> {
  if (response.status >= 500) return FAILED;
  try {
    const body = (await response.json()) as { error?: unknown };
    return typeof body.error === 'string' ? body.error : FAILED;
  } catch {
    return FAILED;
  }
}

/** The name the route gave the file. */
function fileNameOf(response: Response): string {
  return /filename="([^"]+)"/.exec(response.headers.get('Content-Disposition') ?? '')?.[1] ?? 'export';
}

function saveAs(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  // The browser may still be reading the blob when click() returns.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Downloads an export file, or says why it can't (a plain link would save the error as a file). */
export function DownloadButton({
  href,
  children,
  secondary = false,
  label,
}: {
  href: string;
  children: React.ReactNode;
  secondary?: boolean;
  /** Names what is downloaded when the button's text alone doesn't. */
  label?: string;
}): JSX.Element {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function download(): Promise<void> {
    setPending(true);
    setError(null);
    try {
      const response = await fetch(href, { cache: 'no-store' });
      if (response.ok) saveAs(await response.blob(), fileNameOf(response));
      else setError(await errorMessageOf(response));
    } catch {
      setError(FAILED);
    } finally {
      setPending(false);
    }
  }

  const style = secondary
    ? 'border border-gray-200 bg-white text-gray-700 hover:bg-gray-50'
    : 'bg-brand-700 text-white hover:bg-brand-800';

  return (
    <div>
      <button
        type="button"
        onClick={download}
        disabled={pending}
        aria-label={label}
        className={`text-sm font-medium px-4 py-2 rounded-lg transition-colors disabled:opacity-60 ${style}`}
      >
        {pending ? 'Preparing…' : children}
      </button>
      {error && <p role="alert" className="mt-2 text-sm text-red-600">{error}</p>}
    </div>
  );
}

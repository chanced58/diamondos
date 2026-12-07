import type { JSX } from 'react';

/** Shown in place of a league page whose league is visible to signed-in users only. */
export function SignedInOnlyNotice({
  leagueName,
  loginHref,
}: {
  leagueName: string;
  loginHref: string;
}): JSX.Element {
  return (
    <main className="mx-auto max-w-md p-12 text-center">
      <h1 className="text-2xl font-bold">{leagueName}</h1>
      <p className="mt-2 text-gray-600">This league is visible to signed-in users only.</p>
      <a href={loginHref} className="mt-4 inline-block rounded bg-gray-900 px-4 py-2 text-white">
        Sign in
      </a>
    </main>
  );
}

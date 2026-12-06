const MESSAGES = {
  sign_in: 'Player pages in this league are visible to signed-in members.',
  members_only: 'Player pages in this league are visible to its members.',
} as const;

/** Shown instead of a player page the viewer may not see: sign in, or not in the league. */
export function PlayerBlocked({
  reason,
  leagueName,
  slug,
  redirectTo,
}: {
  reason: keyof typeof MESSAGES;
  leagueName: string;
  slug: string;
  redirectTo: string;
}): JSX.Element {
  return (
    <main className="mx-auto max-w-md p-12 text-center">
      <h1 className="text-2xl font-bold">{leagueName}</h1>
      <p className="mt-2 text-app-fg-muted">{MESSAGES[reason]}</p>
      {reason === 'sign_in' ? (
        <a
          href={`/login?redirectTo=${encodeURIComponent(redirectTo)}`}
          className="mt-4 inline-block rounded bg-gray-900 px-4 py-2 text-white"
        >
          Sign in
        </a>
      ) : (
        <a href={`/l/${slug}`} className="mt-4 inline-block text-sm font-medium text-app-fg-muted hover:text-app-fg">
          ← {leagueName}
        </a>
      )}
    </main>
  );
}

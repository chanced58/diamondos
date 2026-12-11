/**
 * The signed-in app's routes: the middleware redirects signed-out visitors away
 * from them, and the floating theme toggle is hidden on them. A disk-walk test
 * keeps this list in sync with `src/app/(app)`.
 *
 * Top-level `(app)` folders are listed by name. `(app)/players` is listed per
 * subfolder, never as bare `/players`, because `(auth)/players/signup` is public.
 */
export const APP_PATH_PREFIXES: readonly string[] = [
  '/admin',
  '/analytics',
  '/bullpen',
  '/compliance',
  '/dashboard',
  '/games',
  '/goals',
  '/league',
  '/live',
  '/messages',
  '/organization',
  '/players/me',
  '/players/profile',
  '/practices',
  '/schedule',
  '/settings',
  '/teams',
  '/tournaments',
  '/training',
];

/** True when `pathname` is a signed-in app route. Matches on a segment boundary. */
export function isAppPath(pathname: string): boolean {
  return APP_PATH_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

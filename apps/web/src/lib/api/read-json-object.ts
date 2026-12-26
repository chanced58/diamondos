import type { NextRequest } from 'next/server';

/**
 * A request's JSON body when it is an object, else null. `null`, arrays,
 * strings and numbers parse as JSON too, so reading a field off them would
 * throw; callers answer 400 for null.
 */
export async function readJsonObject(request: NextRequest): Promise<Record<string, unknown> | null> {
  let parsed: unknown;
  try {
    parsed = await request.json();
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  return parsed as Record<string, unknown>;
}

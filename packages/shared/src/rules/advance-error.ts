/**
 * The fielder charged for a runner's advance, when it was an advance on an
 * error or an overthrow (`BASERUNNER_ADVANCE` reason `error` or `overthrow` with
 * `errorBy`); null otherwise.
 * The one test every error count uses — a fielder's E, the team E in the line
 * score — so the two always agree.
 */
export function advanceErrorBy(payload: Record<string, unknown> | null | undefined): number | null {
  if (payload?.reason !== 'error' && payload?.reason !== 'overthrow') return null;
  return typeof payload.errorBy === 'number' ? payload.errorBy : null;
}

# Historical Import Team Matching Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The import wizard suggests each CSV team from an earlier import, the same name or one clear similar name, and offers only real league and historical teams; then matches each player to a player of that team (current roster or earlier imports) or creates a new player record.

**Architecture:** Pure matchers in `@baseball/shared`. The import service builds the team lists from `league_members` (app teams and league-owned opponent-team members) plus `is_historical` opponent teams, and reads earlier completed batches' saved `mapping.teams` to suggest remembered targets. After the teams are confirmed, a new service call builds each player's options from their team's destination. One migration lets the commit's stat writer create player records for players marked new, in the same transaction. The wizard shows why each team and player was suggested.

**Tech Stack:** TypeScript, Next.js 14 server actions, Supabase JS, zod, jest (+ testing-library/jsdom for the wizard).

**Spec:** `docs/superpowers/specs/2026-12-04-import-team-matching-design.md`

## Global Constraints

- No new table. Batches already save `mapping.teams` (`fn_commit_historical_import` writes `p_details->'mapping'`). One migration, `20261208000001_import_creates_players.sql`, for player creation only. Applied migrations are never edited.
- Created players: `players` row, `team_id` null, `is_active` false, `is_guest_only` false, no `league_players`, no `player_team_memberships`; a `player_external_ids` link under the import's service (`<platform>:<league>`), pointed at the new player. Within one commit a source player's lines share one new player; a later commit's (new) makes another, as the admin chose. The commit is one transaction, so a failed try leaves no player, and a completed batch can't be committed again (`fn_commit_historical_import` raises `BATCH_NOT_COMMITTABLE:completed`), so a retry never makes a second player. The writer also accepts a player on the active roster of an active team of the league. (Revised after the final review.)
- Player options per team destination: app team → its active `player_team_memberships` players plus players earlier imports of this league linked with that `team_id`; opponent-team member or historical team → players earlier imports linked with that `opponent_team_id`; new historical team → none.
- Player default: earlier-import link (`player_external_ids`) when that player is offered; else exactly one offered player with the same first and last name (jersey breaks a tie); else (new). History only is no longer offered.
- Prod is the only database: ask the user before applying the migration, apply it before merge, then set its `schema_migrations.version` to `20261208000001`.
- Suggestion order: earlier import, same name (`sourceTeamKey`), similar name, else new historical team named as in the file.
- Never list league roster records (`opponent_teams.linked_team_id` set) or league-owned opponent teams that are neither league members nor `is_historical`.
- Commit accepts exactly the choices the wizard offers.
- Every team still needs confirming; player matching unchanged.
- Hand-format to `.prettierrc` (`pnpm format:check` cannot run locally): single quotes, trailing commas, line length as in the surrounding file.

## Review Focus

1. A remembered target pointing at a team that has since left the league, or a historical team since deleted: it must fall through to the next rule, not be suggested. (Task 2 test.)
2. A remembered `new_historical` target whose name now names an existing historical team: suggest that historical team. (Task 2 test.)
3. Two league teams both similar ("Tigers" vs "Rockford Tigers" and "Elgin Tigers"): no similar suggestion. (Task 1 test.)
4. In a league that schedules its own games, a new historical team named like a league team must not reuse that team's roster record at commit. (Task 2 test.)
5. Rows with no team (key `''`, name `''`): never matched by memory or similarity. (Tasks 1 and 2 tests.)
6. A commit retried after its first try created players: no second player for the same source player. (Task 5 pgTAP.)
7. A matched player id that isn't among that player's team options (a crafted request, or a team changed after the players were built): refused before anything is written. (Task 6 test.)
8. The same source player on two teams in one file. A synthetic id (`syn:<name>@<team>`) differs per team, so two decisions; an explicit source PlayerID is the same person on both teams, so one decision offered both teams' players, checked against both at commit (`offeredPlayers`). (Task 6 test; revised after the final review.)

---

### Task 1: Similar-name matcher

**Files:**
- Create: `packages/shared/src/integrations/historical/team-matching.ts`
- Modify: `packages/shared/src/integrations/historical/index.ts` (add `export * from './team-matching';`)
- Test: `packages/shared/src/integrations/historical/__tests__/team-matching.test.ts`

**Interfaces:**
- Consumes: `sourceTeamKey(team: string): string` from `./player-matching`.
- Produces:
  - `teamNameWords(name: string): string[]` — `sourceTeamKey(name)` split on spaces, a leading `the` dropped.
  - `findSimilarTeam<T extends { name: string }>(sourceName: string, leagueTeams: readonly T[], historicalTeams: readonly T[]): T | null`

- [ ] **Step 1: Write the failing tests**

```ts
import { findSimilarTeam, teamNameWords } from '../team-matching';

const t = (name: string) => ({ name });

describe('teamNameWords', () => {
  it('lowercases, drops punctuation and a leading "the"', () => {
    expect(teamNameWords('The Rockford  Tigers!')).toEqual(['rockford', 'tigers']);
    expect(teamNameWords('')).toEqual([]);
  });
});

describe('findSimilarTeam', () => {
  it('matches when one name holds every word of the other', () => {
    const tigers = t('Rockford Tigers');
    expect(findSimilarTeam('Tigers', [tigers, t('Comets')], [])).toBe(tigers);
    const short = t('Tigers');
    expect(findSimilarTeam('Rockford Tigers', [short], [])).toBe(short);
  });

  it('matches a name a couple of letters off', () => {
    const team = t('Rockford Tigers');
    expect(findSimilarTeam('Rockford Tigres', [team], [])).toBe(team);
    expect(findSimilarTeam('Rockford Lions', [team], [])).toBeNull();
  });

  it('does not count short words or short names', () => {
    expect(findSimilarTeam('A s', [t('A s Baseball')], [])).toBeNull();
    expect(findSimilarTeam('Cubs', [t('Cats')], [])).toBeNull();
  });

  it('suggests nothing when two league teams are equally similar', () => {
    expect(findSimilarTeam('Tigers', [t('Rockford Tigers'), t('Elgin Tigers')], [])).toBeNull();
  });

  it('prefers one similar league team over a similar historical team', () => {
    const league = t('Rockford Tigers');
    expect(findSimilarTeam('Tigers', [league], [t('Old Tigers')])).toBe(league);
  });

  it('falls back to exactly one similar historical team', () => {
    const old = t('Old Tigers');
    expect(findSimilarTeam('Tigers', [t('Comets')], [old])).toBe(old);
    expect(findSimilarTeam('Tigers', [], [old, t('Elgin Tigers')])).toBeNull();
  });

  it('never matches rows with no team', () => {
    expect(findSimilarTeam('', [t('Comets')], [t('Rockets')])).toBeNull();
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `pnpm --filter @baseball/shared test -- team-matching`
Expected: FAIL, cannot find module `../team-matching`.

- [ ] **Step 3: Implement `teamNameWords` and `findSimilarTeam` in `team-matching.ts`**

Similar = (a) the smaller word set is non-empty, contains a word of 3+ letters, and every word in it is in the larger set; or (b) both `sourceTeamKey` strings are 6+ characters and their Levenshtein distance is 1 or 2 (write a small local `editDistance(a, b)`). Collect similar league teams; exactly one → return it; more than one → `null`; none → same rule on historical teams. Doc-comment both exports in the repo's style.

- [ ] **Step 4: Run to verify it passes**

Run: `pnpm --filter @baseball/shared test -- team-matching`
Expected: PASS (8 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/shared/src/integrations/historical/team-matching.ts packages/shared/src/integrations/historical/index.ts packages/shared/src/integrations/historical/__tests__/team-matching.test.ts
git commit -m "feat(shared): similar team name matcher for historical imports"
```

---

### Task 2: Service team lists, remembered and similar suggestions

**Files:**
- Modify: `apps/web/src/lib/services/historical-import/historical-import.ts` (`ImportTeamOption`, `SourceTeamPreview`, `loadLeagueTeams`, `suggestTeam`, `previewHistoricalImport`, `resolveTeamTargets`)
- Test: `apps/web/src/lib/services/historical-import/__tests__/historical-import.test.ts`

**Interfaces:**
- Consumes: `findSimilarTeam`, `sourceTeamKey`, `subjectTeamSchema`, `SubjectTeam` from `@baseball/shared`.
- Produces (Task 3 relies on these):
  - `ImportTeamOption = { id: string; name: string; kind: 'team' | 'opponent' }` — `teams` holds both kinds (league members), `historicalTeams` only `'opponent'`.
  - `type TeamSuggestionReason = 'earlier_import' | 'same_name' | 'similar_name' | 'none'` (exported).
  - `SourceTeamPreview` gains `suggestionReason: TeamSuggestionReason`.

- [ ] **Step 1: Write the failing tests**

Change `leagueResults()` so `import_batches.select` is a function: `call.filters.status === 'completed'` → `{ data: earlierBatches }` (default `[]`, a new optional second parameter of `leagueResults`), else `{ data: batch }`. Every existing `teams` fixture becomes `{ team_id, opponent_team_id: null, teams: {...}, opponent_teams: null }`, and opponent rows carry `is_historical` and `linked_team_id`. Add constants `MEMBER_OPPONENT_ID` and `ROSTER_RECORD_ID` (new uuids). New tests:

```ts
describe('previewHistoricalImport team suggestions', () => {
  const preview = (results: ReturnType<typeof leagueResults>) =>
    previewHistoricalImport(importDb(results).db, ACTOR, {
      batchId: BATCH_ID, leagueId: LEAGUE_ID, ...MAPPED, mappings: mappingsFor(), seasonContext: SEASON,
    });
  const suggestions = (r: Awaited<ReturnType<typeof preview>>) =>
    r.ok ? r.data.sourceTeams.map((t) => [t.name, t.suggestion, t.suggestionReason]) : r;

  it('says a same-name match is the same name, and a new historical team has no reason', async () => {
    expect(suggestions(await preview(leagueResults()))).toEqual([
      ['Comets', { kind: 'team', teamId: TEAM_ID }, 'same_name'],
      ['Rockets', { kind: 'new_historical', name: 'Rockets', abbreviation: null }, 'none'],
    ]);
  });

  it('suggests what the newest earlier import chose, ahead of the same name', async () => {
    const earlier = [
      { mapping: { teams: [{ sourceTeamKey: 'comets', target: { kind: 'opponent', opponentTeamId: HISTORICAL_ID } }] } },
      { mapping: { teams: [{ sourceTeamKey: 'comets', target: { kind: 'team', teamId: TEAM_ID } }] } },
    ];
    const results = leagueResults(BATCH, earlier);
    results['opponent_teams.select'] = { data: [{ id: HISTORICAL_ID, name: 'Old Comets', is_historical: true, linked_team_id: null }] };
    expect(suggestions(await preview(results))[0]).toEqual(['Comets', { kind: 'opponent', opponentTeamId: HISTORICAL_ID }, 'earlier_import']);
  });

  it('skips a remembered team that is no longer offered', async () => {
    const gone = '88888888-8888-4888-8888-888888888888';
    const earlier = [{ mapping: { teams: [{ sourceTeamKey: 'comets', target: { kind: 'team', teamId: gone } }] } }];
    expect(suggestions(await preview(leagueResults(BATCH, earlier)))[0]).toEqual(['Comets', { kind: 'team', teamId: TEAM_ID }, 'same_name']);
  });

  it('turns a remembered new historical team into the historical team it created', async () => {
    const earlier = [{ mapping: { teams: [{ sourceTeamKey: 'rockets', target: { kind: 'new_historical', name: 'Rockford Rockets' } }] } }];
    const results = leagueResults(BATCH, earlier);
    results['opponent_teams.select'] = { data: [{ id: HISTORICAL_ID, name: 'Rockford Rockets', is_historical: true, linked_team_id: null }] };
    expect(suggestions(await preview(results))[1]).toEqual(['Rockets', { kind: 'opponent', opponentTeamId: HISTORICAL_ID }, 'earlier_import']);
  });

  it('suggests one clearly similar team', async () => {
    const results = leagueResults();
    results['league_members.select'] = { data: [{ team_id: TEAM_ID, opponent_team_id: null, teams: { id: TEAM_ID, name: 'Valley Comets' }, opponent_teams: null }] };
    expect(suggestions(await preview(results))[0]).toEqual(['Comets', { kind: 'team', teamId: TEAM_ID }, 'similar_name']);
  });

  it('lists opponent-team members as league teams and leaves roster records out', async () => {
    const results = leagueResults();
    results['league_members.select'] = { data: [
      { team_id: TEAM_ID, opponent_team_id: null, teams: { id: TEAM_ID, name: 'Comets' }, opponent_teams: null },
      { team_id: null, opponent_team_id: MEMBER_OPPONENT_ID, teams: null, opponent_teams: { id: MEMBER_OPPONENT_ID, name: 'Rockets' } },
    ] };
    results['opponent_teams.select'] = { data: [
      { id: MEMBER_OPPONENT_ID, name: 'Rockets', is_historical: false, linked_team_id: null },
      { id: ROSTER_RECORD_ID, name: 'Comets', is_historical: false, linked_team_id: TEAM_ID },
    ] };
    expect(suggestions(await preview(results))[1]).toEqual(['Rockets', { kind: 'opponent', opponentTeamId: MEMBER_OPPONENT_ID }, 'same_name']);
  });
});
```

In `describe('commitHistoricalImport')` add:

```ts
it('creates a new historical team rather than reuse a roster record of the same name', async () => {
  const results = leagueResults();
  results['opponent_teams.select'] = { data: [{ id: ROSTER_RECORD_ID, name: 'Rockets', is_historical: false, linked_team_id: TEAM_ID }] };
  const { db, rpcCall } = importDb(results, {
    fn_create_historical_opponent_team: { data: { id: HISTORICAL_ID } },
    fn_commit_historical_import: { data: { playerLines: 2, linkedLines: 1, teamLines: 0 } },
  });
  const result = await commitHistoricalImport(db, ACTOR, commitInput);
  expect(result.ok).toBe(true);
  expect(rpcCall('fn_create_historical_opponent_team')).toMatchObject({ p_name: 'Rockets' });
});

it('refuses a roster record as a destination', async () => {
  const results = leagueResults();
  results['opponent_teams.select'] = { data: [{ id: ROSTER_RECORD_ID, name: 'Comets', is_historical: false, linked_team_id: TEAM_ID }] };
  const { db, rpcCall } = importDb(results);
  const input = { ...commitInput, teamMap: [{ ...teamMap[0], target: { kind: 'opponent' as const, opponentTeamId: ROSTER_RECORD_ID } }, teamMap[1]] };
  expect(await commitHistoricalImport(db, ACTOR, input)).toMatchObject({ ok: false, code: 'invalid' });
  expect(rpcCall('fn_commit_historical_import')).toBeUndefined();
});
```

(Check `rpcCall`'s return for an rpc never called and adjust the last assertion to match the helper.)

- [ ] **Step 2: Run to verify they fail**

Run: `pnpm --filter web test -- services/historical-import/__tests__/historical-import`
Expected: FAIL — `suggestionReason` undefined, roster record reused / accepted, earlier-import order ignored.

- [ ] **Step 3: Implement**

- `loadLeagueTeams`: select `league_members` `team_id, opponent_team_id, teams(id, name), opponent_teams(id, name)` and `opponent_teams` `id, name, is_historical, linked_team_id` for the league. `teams` = app-team members (`kind: 'team'`) plus opponent-team members (`kind: 'opponent'`), sorted by name. `historicalTeams` = `is_historical` opponent teams that are not members, `kind: 'opponent'`, sorted by name.
- `loadRememberedTeamTargets(db, leagueId, batchId): Promise<{ sourceTeamKey: string; target: SubjectTeam }[]>`: `import_batches` `mapping` where `league_id`, `status = 'completed'`, `id != batchId`, ordered `committed_at` desc, limit 100; flatten `mapping.teams` newest first, keeping entries whose `target` passes `subjectTeamSchema.safeParse`. On a read error, `console.error` with the league id and return `[]` (memory is advisory; preview goes on). Ruling: spec silent on read failure.
- `suggestTeam(source, lists, remembered)` returns `{ suggestion, reason }`: skip memory and similarity when `source.key === ''`; first remembered entry for `source.key` that resolves (`team`/`opponent` id present in the lists → that option's target; `new_historical` → historical team whose `sourceTeamKey(name)` equals the name's) → `earlier_import`; same key in `teams` then `historicalTeams` → `same_name`; `findSimilarTeam(source.name, teams, historicalTeams)` → `similar_name`; else `new_historical`, `none`. An option's target is `{ kind: 'team', teamId }` or `{ kind: 'opponent', opponentTeamId }` by its `kind`.
- `previewHistoricalImport`: read the remembered targets in the same `Promise.all`; map `sourceTeams` to `{ ...team, suggestion, suggestionReason }`.
- `resolveTeamTargets`: `team` targets must be a `kind: 'team'` option; `opponent` targets must be a `kind: 'opponent'` option in either list; `historicalByKey` built from `historicalTeams` only.
- Update `SourceTeamPreview`'s doc comment.

- [ ] **Step 4: Run to verify they pass**

Run: `pnpm --filter web test -- services/historical-import/__tests__/historical-import`
Expected: PASS, all tests in the file.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/lib/services/historical-import/historical-import.ts apps/web/src/lib/services/historical-import/__tests__/historical-import.test.ts
git commit -m "feat(import): remember and suggest similar teams, list only real league and historical teams"
```

---

### Task 3: Wizard reasons and labels, docs

**Files:**
- Modify: `apps/web/src/app/(app)/league/admin/import/ImportWizardClient.tsx` (`targetValue` unchanged; option values, `teamStatus`, `existingTeamNamed`, `targetName`, `TeamsStep`)
- Test: `apps/web/src/app/(app)/league/admin/import/__tests__/ImportWizardClient.test.tsx`
- Modify: `CLAUDE.md` (HistoricalImport glossary entry)

**Interfaces:**
- Consumes: `ImportTeamOption` with `kind`, `SourceTeamPreview.suggestionReason`, `TeamSuggestionReason` from Task 2.

- [ ] **Step 1: Write the failing tests**

Fixtures: `teams={[{ id: TEAM_ID, name: 'Comets', kind: 'team' }]}`; the preview's source teams get `suggestionReason` (`'same_name'` for Comets, `'none'` for Rockets). Add to `describe('ImportWizardClient team confirmation')`:

```ts
it('says why each team was suggested, until the admin changes it', async () => {
  const p = preview();
  p.sourceTeams[0] = { ...p.sourceTeams[0], suggestionReason: 'earlier_import' };
  await reachTeams(p);
  expect(screen.getByText('Matched by an earlier import')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Comets'), { target: { value: 'new' } });
  expect(screen.queryByText('Matched by an earlier import')).toBeNull();
});

it('asks the admin to check a similar-name suggestion', async () => {
  const p = preview();
  p.sourceTeams[0] = { ...p.sourceTeams[0], suggestionReason: 'similar_name' };
  await reachTeams(p);
  expect(screen.getByText('Similar name, check it')).toBeTruthy();
});

it('offers a league-owned opponent team as a team in this league', async () => {
  const member = '99999999-9999-4999-8999-999999999999';
  await reachTeams(preview(), {
    teams: [{ id: TEAM_ID, name: 'Comets', kind: 'team' }, { id: member, name: 'Rockets', kind: 'opponent' }],
  });
  fireEvent.change(screen.getByLabelText('Rockets'), { target: { value: `opponent:${member}` } });
  expect(screen.getAllByText('Already in this league')).toHaveLength(2);
  expect(screen.getByRole('group', { name: 'Historical teams (no longer in the league)' })).toBeTruthy();
});
```

`reachTeams` gains an optional second argument of wizard prop overrides passed to `renderWizard`. The third test's group assertion needs a historical team in the props for the optgroup to render; pass `historicalTeams: [{ id: HISTORICAL_ID, name: 'Old Comets', kind: 'opponent' }]` (add the constant). If jsdom doesn't expose `optgroup` as role `group`, assert on the `label` attribute instead.

- [ ] **Step 2: Run to verify they fail**

Run: `pnpm --filter web test -- league/admin/import`
Expected: FAIL — reason text not found; the opponent member shows as historical.

- [ ] **Step 3: Implement**

- Options: `value={`${t.kind}:${t.id}`}` in both groups; group labels "Teams in this league" and "Historical teams (no longer in the league)"; the new choice reads "New historical team (no longer in the league)…".
- `teamStatus(target, teams)`: `team` → league team; `opponent` → league team when its id is in `teams`, else historical; `new_historical` → new.
- `existingTeamNamed` and `targetName` build targets and look up names by option `kind` (search both lists for `opponent`).
- `TEAM_SUGGESTION_REASON_LABELS: Record<TeamSuggestionReason, string | null>` = `earlier_import` "Matched by an earlier import", `same_name` "Same name", `similar_name` "Similar name, check it", `none` null. Under the badge, show the label while `targetValue(target) === targetValue(source.suggestion)`.
- Update the Teams step's help text to say historical means no longer in the league and that suggestions come from earlier imports, the same name or a similar name.
- `CLAUDE.md` HistoricalImport: replace the sentence about putting each source team on a league team, historical team or new one with the suggestion order (earlier completed import's saved choice, same name, one clear similar name via `findSimilarTeam`, else a new historical team), that league teams include league-owned opponent-team members and that roster records are never offered.

- [ ] **Step 4: Run to verify they pass, then the suites and type checks**

Run: `pnpm --filter web test -- league/admin/import services/historical-import` → PASS.
Run: `pnpm --filter web type-check && pnpm --filter @baseball/shared type-check` → no errors.
Run: `pnpm --filter web test && pnpm --filter @baseball/shared test` → all pass.

- [ ] **Step 5: Commit**

```bash
git add "apps/web/src/app/(app)/league/admin/import/ImportWizardClient.tsx" "apps/web/src/app/(app)/league/admin/import/__tests__/ImportWizardClient.test.tsx" CLAUDE.md
git commit -m "feat(import): show why each team was suggested in the import wizard"
```

---

### Task 4: Shared player decision and same-name matcher

**Files:**
- Modify: `packages/shared/src/validation/historical-import.ts` (`reconcileDecisionSchema`, new `previewImportPlayersInputSchema`)
- Modify: `packages/shared/src/integrations/historical/team-matching.ts`
- Test: `packages/shared/src/integrations/historical/__tests__/team-matching.test.ts`, `packages/shared/src/validation/__tests__/historical-import.test.ts` (create if absent)

**Interfaces:**
- Consumes: `sourceIdentityKey(text: string): string` from `./player-matching`.
- Produces:
  - `reconcileDecisionSchema` gains `{ action: 'create', externalPlayerId }` (same id limits as the others). `history_only` stays valid for older clients.
  - `previewImportPlayersInputSchema = previewImportInputSchema.extend({ teamMap: z.array(teamMapEntrySchema).max(500) })`, type `PreviewImportPlayersInput`.
  - `findSameNamePlayer<T extends { firstName: string; lastName: string; jerseyNumber: number | null }>(source: { firstName: string; lastName: string; jerseyNumber: number | null }, players: readonly T[]): T | null`

- [ ] **Step 1: Write the failing tests**

```ts
describe('findSameNamePlayer', () => {
  const p = (firstName: string, lastName: string, jerseyNumber: number | null = null) => ({ firstName, lastName, jerseyNumber });

  it('finds the one player with the same first and last name, ignoring case and accents', () => {
    const ada = p('Ada', 'Lovelace', 5);
    expect(findSameNamePlayer(p('ADA', 'lovelace'), [ada, p('Alan', 'Turing')])).toBe(ada);
    expect(findSameNamePlayer(p('José', 'Diaz'), [p('Jose', 'Díaz')])).not.toBeNull();
  });

  it('breaks a tie by jersey, else finds nobody', () => {
    const five = p('Ada', 'Lovelace', 5);
    expect(findSameNamePlayer(p('Ada', 'Lovelace', 5), [five, p('Ada', 'Lovelace', 9)])).toBe(five);
    expect(findSameNamePlayer(p('Ada', 'Lovelace', 7), [five, p('Ada', 'Lovelace', 9)])).toBeNull();
    expect(findSameNamePlayer(p('Ada', 'Lovelace'), [five, p('Ada', 'Lovelace', 9)])).toBeNull();
  });

  it('needs both names', () => {
    expect(findSameNamePlayer(p('', 'Lovelace'), [p('', 'Lovelace')])).toBeNull();
    expect(findSameNamePlayer(p('Ada', 'Lovelace'), [p('Ada', 'Byron')])).toBeNull();
  });
});
```

```ts
it('accepts a create decision', () => {
  expect(reconcileDecisionSchema.safeParse({ action: 'create', externalPlayerId: 'syn:ada lovelace@comets' }).success).toBe(true);
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `pnpm --filter @baseball/shared test -- team-matching historical-import`
Expected: FAIL — `findSameNamePlayer` not exported; `create` rejected.

- [ ] **Step 3: Implement** both schema changes and `findSameNamePlayer` (compare `sourceIdentityKey` of each name; empty first or last name → `null`; one name match → it; several → the one whose jersey equals the source's when exactly one does; else `null`).

- [ ] **Step 4: Run to verify they pass**

Run: `pnpm --filter @baseball/shared test -- team-matching historical-import` → PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/shared/src
git commit -m "feat(shared): create decision and same-name player matcher for historical imports"
```

---

### Task 5: Migration — the stat writer creates players marked new

**Files:**
- Create: `supabase/migrations/20261208000001_import_creates_players.sql`
- Modify: `supabase/tests/database/historical-import-portal.test.sql` (raise `plan(32)` by the new count)
- Modify: `packages/database/src/types/supabase.ts` only if a signature changes (it should not)

**Interfaces:**
- Consumes: today's `fn_commit_historical_player_stats(p_batch_id uuid, p_actor uuid, p_rows jsonb)` (`20261203000000`, lines 312–435). Copy it whole and change only what's below; restate its grants (service role only).
- Produces: each player row may carry `"newPlayer": true` with `"firstName"`, `"lastName"` (and the existing `"jerseyNumber"`, `"externalPlayerId"`); `playerId` is then ignored. The function's result gains `"created"`. `fn_commit_historical_import` passes it on as `playersCreated` (copy it whole too; add `'playersCreated', v_players->'created'` to its result and `players_created` to `counts`).

- [ ] **Step 1: Write the failing pgTAP cases** in `historical-import-portal.test.sql`, as the service role on a new previewed batch of League L (reuse the file's fixtures and style):
  1. Commit two rows for one new player (`newPlayer` true, same `externalPlayerId`, team T): `is(count of players named so, 1)`, the player has `team_id` null and `is_active` false, has no `league_players` and no `player_team_memberships` row, has a `player_external_ids` link under `home_team:<L>`, and both stat rows carry that `player_id`.
  2. Commit the same new row on a second batch: a second player is made, the earlier batch keeps its player, and the link names the new one. (Revised after review; a failed commit leaves no player because it is one transaction.)
  3. A row with `playerId` of a player in no league and not known to L's imports: `throws_ok(..., '22023')` (`PLAYER_NOT_IN_LEAGUE`).
  4. A row with `playerId` of the player created in case 1 (known only through its link): `lives_ok`.
  5. `newPlayer` true with no `externalPlayerId`: `throws_ok(..., '22023')`.

- [ ] **Step 2: Note how it fails.** pgTAP runs only in CI's `database` job (no local `psql`); the run on push shows the new cases failing until Step 3 lands in the same push — so write Step 3 before pushing and expect CI to pass.

- [ ] **Step 3: Write the migration.**
  - Before the stats loop: for each distinct `externalPlayerId` among rows with `newPlayer` true, always insert a `players` row (`first_name`, `last_name`, `jersey_number`, `team_id` null, `is_active` false, `is_guest_only` false) and upsert its `player_external_ids` row (`on conflict (service, external_id) do update`, `confidence 'coach_confirmed'`, `linked_by p_actor`), counting `v_created`. Keep the mapping in a temp table or a jsonb object keyed by external id. Missing `externalPlayerId` on a new row → `raise exception 'NEW_PLAYER_NEEDS_ID' using errcode = '22023'`.
  - In the loop: a `newPlayer` row takes its player from that mapping.
  - Replace the `league_players` check: the player passes when in `league_players` for `v_league_id`, or on the active roster (`player_team_memberships`) of an active `league_members` team of `v_league_id`, or linked in `player_external_ids` under `v_service`, or already on a `historical_player_game_stats` row of `v_league_id` from another batch. Same exception otherwise.
  - Header comment: what changed and why (players created by an import stay out of the league's player lists; their history is the stat rows).

- [ ] **Step 4: Verify**

Run: `git push` after Task 6 (or push this commit alone) and check CI's `database` job.
Expected: the `database` job passes with the new plan count.

- [ ] **Step 5: Commit**

```bash
git add supabase/migrations/20261208000001_import_creates_players.sql supabase/tests/database/historical-import-portal.test.sql
git commit -m "feat(db): historical import creates player records for players marked new"
```

---

### Task 6: Service — player options per team, commit with create

**Files:**
- Modify: `apps/web/src/lib/services/historical-import/historical-import.ts`
- Modify: `apps/web/src/app/(app)/league/admin/import/actions.ts` (add `previewImportPlayersAction`, same shape as `previewImportAction`)
- Test: `apps/web/src/lib/services/historical-import/__tests__/historical-import.test.ts`

**Interfaces:**
- Consumes: Task 2's `loadLeagueTeams`/`ImportTeamOption`, Task 4's schemas and `findSameNamePlayer`, Task 5's `newPlayer` rows and `playersCreated`.
- Produces (Task 7 relies on these):
  - `interface TeamPlayerOption { playerId: string; label: string }` — label `First Last #J` (no `#` part without a jersey), plus ` (roster)` for a current-roster player.
  - `type PlayerSuggestionReason = 'earlier_import' | 'same_name'`
  - `interface ImportPlayerPreview { externalPlayerId: string; playerName: string; jerseyNumber: number | null; sourceTeam: string | null; hasBatting: boolean; hasPitching: boolean; options: TeamPlayerOption[]; suggestion: { playerId: string; reason: PlayerSuggestionReason } | null }`
  - `previewImportPlayers(db, actorUserId, rawInput: unknown): Promise<ServiceResult<{ players: ImportPlayerPreview[] }>>`
  - `PreviewResult` loses `players`; `previewPlayers`, `loadMatchCandidates`'s preview use and the league-wide matching go. `PlayerPreview` is replaced by `ImportPlayerPreview`.
  - `CommitResult` gains `playersCreated: number`.

- [ ] **Step 1: Write the failing tests.** Replace the four league-wide player tests in `describe('previewHistoricalImport')` with a `describe('previewImportPlayers')` using `leagueResults()` plus new keys: `player_team_memberships.select` (roster: `{ player_id, players: { id, first_name, last_name, jersey_number } }`), `historical_player_game_stats.select` (earlier links: a function on `call.filters` — `team_id` or `opponent_team_id` — returning `{ player_id }` rows; paged), `players.select` (the earlier-linked players by id), `player_external_ids.select`. Cases:
  1. `'offers the team's roster and players earlier imports put on it, and suggests the same name'` — Comets → TEAM_ID with roster Ada #5 and an earlier-imported Grace: Ada's options are `[Ada Lovelace #5 (roster), Grace Hopper]` in name order, suggestion `{ playerId: PLAYER_ID, reason: 'same_name' }`.
  2. `'suggests the player an earlier import linked, when that player is offered'` — `player_external_ids` links `syn:ada lovelace@comets` to OTHER_PLAYER_ID who is among the options → `reason: 'earlier_import'`; when the linked player isn't offered, falls back to same name.
  3. `'offers nobody for a new historical team'` — Rockets → new_historical: Zed's options `[]`, suggestion `null`.
  4. `'offers players earlier imports put on a historical team'` — Rockets → `{ kind: 'opponent', opponentTeamId: HISTORICAL_ID }` (listed as historical): reads stats by `opponent_team_id`.
  5. `'refuses a team map pointing at a team the league does not offer'` → `invalid`.
  6. `'offers a source player on two teams every player of both teams, as one player'` — Review Focus 8: an explicit PlayerID on Comets and Rockets gets one row with both teams' players, and a match to the second team's player passes commit.
  In `describe('commitHistoricalImport')`:
  7. `'creates new players in the database call and reports how many'` — decision `{ action: 'create' }` for Zed → his row has `newPlayer: true, firstName: 'Zed', lastName: ''` (whatever the parser gives), `playerId: null`; result `playersCreated` from the rpc's `playersCreated`.
  8. `"refuses a match to a player who isn't offered for that player's team, writing nothing"` — replaces the existing "isn't in the league" test (Review Focus 7).
  Update the existing commit test's expected result with `playersCreated: 0` and its rpc result with `playersCreated: 0`.

- [ ] **Step 2: Run to verify they fail**

Run: `pnpm --filter web test -- services/historical-import/__tests__/historical-import`
Expected: FAIL — `previewImportPlayers` not exported; commit sends no `newPlayer`.

- [ ] **Step 3: Implement.**
  - `loadTeamPlayerOptions(db, leagueId, targets: Map<string, SubjectTeam>): Promise<ServiceResult<Map<string, TeamPlayerOption[]>>>` keyed by source team key: per distinct destination, roster (app teams only: `player_team_memberships` `is_active = true`, `team_id`) plus distinct `player_id`s from `historical_player_game_stats` (`league_id`, `team_id` or `opponent_team_id`, `player_id` not null; page with `.range` like `loadMatchCandidates`) loaded from `players` in `ID_CHUNK`s; de-duplicated, sorted by last then first name. Read errors → `failed` with a logged league id.
  - `previewImportPlayers`: parse `previewImportPlayersInputSchema`; authorize, `refuseUnreadyLeague`, `loadBatch`, `buildFromBatch`; check each team map target against `loadLeagueTeams` (an id not offered → `invalid` "Go back to Teams: a team choice is no longer available."); options per source team; earlier links via `loadEarlierMatches`; one `ImportPlayerPreview` per `externalPlayerId` (merge batting/pitching as `previewPlayers` did), suggestion per the Global Constraints.
  - `commitHistoricalImport`: replace the league-wide matched-player check with: build the options for the confirmed team map; every `match` decision's `playerId` must be among its player's team options, else `invalid` "A matched player isn't on that team." before any write. Rows: `create` → `newPlayer: true, firstName, lastName, playerId: null`; `match` → `playerId`; `history_only` or none → `playerId: null`. `playersCreated` from the rpc result (default 0).
  - `actions.ts`: `previewImportPlayersAction(input: PreviewImportPlayersInput)` wrapping `previewImportPlayers`.

- [ ] **Step 4: Run to verify they pass**

Run: `pnpm --filter web test -- services/historical-import league/admin/import` → PASS (the wizard tests may now fail on types; Task 7 fixes them).

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/lib/services/historical-import "apps/web/src/app/(app)/league/admin/import/actions.ts"
git commit -m "feat(import): offer each player their team's players and create new ones on commit"
```

---

### Task 7: Wizard Players step, docs

**Files:**
- Modify: `apps/web/src/app/(app)/league/admin/import/ImportWizardClient.tsx` (state, Teams → Players transition, `PlayersStep`, `reconciliation()`, Review and Done counts)
- Test: `apps/web/src/app/(app)/league/admin/import/__tests__/ImportWizardClient.test.tsx`
- Modify: `CLAUDE.md` (HistoricalImport entry; Database bullet for `20261208000001`)

**Interfaces:**
- Consumes: `previewImportPlayersAction`, `ImportPlayerPreview`, `PlayerSuggestionReason`, `CommitResult.playersCreated` from Task 6.

- [ ] **Step 1: Write the failing tests.** Mock `previewImportPlayersAction` in the `jest.mock('../actions')` block; move `players` out of the `preview()` fixture into a `playersPreview()` fixture of `ImportPlayerPreview[]`. Replace the existing players test with:
  1. `'builds the players from the confirmed teams'` — after Confirm all and Continue on Teams, `previewImportPlayersAction` was called with the preview request plus `teamMap` (each entry confirmed).
  2. `'offers the team's players and (new), defaulting to the suggestion'` — Ada has options `[Ada Lovelace #5 (roster), Grace Hopper]` and suggestion `same_name`: her select shows `Ada Lovelace #5 (roster)` selected and the line "Same name, check it"; Zed (no options) shows `(new)` selected.
  3. `'sends matches and new players on import'` — commit's `reconciliation` is `[{ action: 'match', externalPlayerId: 'syn:ada lovelace@comets', playerId: PLAYER_ID }, { action: 'create', externalPlayerId: 'syn:zed@rockets' }]`.
  4. `'rebuilds the players after going back and changing a team'` — Back to Teams, change Rockets, Continue: `previewImportPlayersAction` called twice, decisions reset to the new suggestions.
  5. Done step shows "N new players created".

- [ ] **Step 2: Run to verify they fail**

Run: `pnpm --filter web test -- league/admin/import`
Expected: FAIL.

- [ ] **Step 3: Implement.**
  - Teams step's Continue runs `previewImportPlayersAction({ ...previewRequest, teamMap })` (with the shared `run` error handling), sets `players` and `decisions` (`suggestion?.playerId ?? NEW_PLAYER`, `const NEW_PLAYER = 'new'`), then goes to `players`. Remove `HISTORY_ONLY` and `matchOptions`.
  - `PlayersStep`: rows grouped by source team then name; each has a select labeled `What to do with <name>` with `Match <label>` options and `(new)`; under it the reason line ("Matched by an earlier import" / "Same name, check it") while the choice equals the suggestion. Help text: match links stats to that player; (new) creates a player record that later seasons' imports will offer.
  - `reconciliation()`: `NEW_PLAYER` → `create`; an id among the player's options → `match`; anything else → `create`.
  - Review: "N matched, M new"; Done: add `result.playersCreated` new players.
  - `CLAUDE.md`: HistoricalImport — replace the player-matching sentences (league-wide `auto`/`suggest`, history only by default) with: after teams are confirmed, `previewImportPlayers` offers each player their team's players (current roster for an app team, plus players earlier imports of the league put on that team), suggests an earlier-import link or one same-name player, else (new); (new) creates an inactive player with no team, league registration or membership (`20261208000001`), linked in `player_external_ids`, whose history is the stat rows; the stat writer accepts players the league's imports know. Database section: a bullet that `20261208000001` must be applied before deploying the web code that sends `newPlayer` rows.

- [ ] **Step 4: Run everything**

Run: `pnpm --filter web test && pnpm --filter @baseball/shared test` → all pass.
Run: `pnpm --filter web type-check && pnpm --filter @baseball/shared type-check && pnpm lint` → no errors.

- [ ] **Step 5: Commit**

```bash
git add "apps/web/src/app/(app)/league/admin/import" CLAUDE.md
git commit -m "feat(import): players step matches to the team's players or creates new ones"
```

---

### Task 8: Ship

- [ ] Final whole-branch review (fresh reviewer, most capable model) per superpowers:executing-plans; fix Critical/Important with tests.
- [ ] `~/.local/bin/coderabbit review --agent --committed --base-commit $(git merge-base origin/main HEAD) -c CLAUDE.md`; fix what holds up.
- [ ] Push the branch, open the PR, and confirm CI (`checks`, `edge-functions`, `database`) passes.
- [ ] Ask the user before applying `20261208000001` to prod; on yes, apply with the Supabase MCP, set `schema_migrations.version` to `20261208000001`, and check the function's new behavior with a rolled-back smoke test (raise at the end so nothing stays).

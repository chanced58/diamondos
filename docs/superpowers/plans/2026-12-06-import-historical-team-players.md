# Import: league-wide player matching and similar-team hints — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In the historical import wizard, let any imported player be matched to any player the league knows, and stop preselecting a current team on a similar name alone.

**Architecture:** Web-only. `historical-import.ts` gains a league-players loader used by `previewImportPlayers` (new top-level `leaguePlayers`, new suggestion fallback) and by the commit's match check; `suggestTeam` returns a `similarTeam` hint instead of a similar-name suggestion. `ImportWizardClient.tsx` renders a league search per player row and a "Use it" hint per team row.

**Tech Stack:** Next.js 14 server actions, Supabase JS, jest + Testing Library, the services' `fakeDb`.

**Spec:** `docs/superpowers/specs/2026-12-06-import-historical-team-players-design.md`

## Global Constraints

- No migration: the league-player set mirrors what `fn_commit_historical_player_stats` (`20261208000001`) already accepts.
- Guest-only identities (`players.is_guest_only`) are never offered.
- Exact-name and earlier-import team suggestions are unchanged.
- Hint copy: `Similar to {name} in this league` / `Similar to the historical team {name}`, button `Use it`.
- Player reason label for the new reason: `Same name elsewhere in the league, check it`.

## Review Focus

1. A league player who is also on the team's own list appears once, not twice, in the row's select.
2. A suggested league player (not in the team options) is shown as the selected value, not silently replaced by (new).
3. A commit matching a league player outside the team's list succeeds; a player outside the league is still refused.
4. A guest-only player in `league_players` is never offered or accepted by the service check.
5. A similar-name hint disappears once the admin picks any team; the exact same-name warning still wins when both apply.

---

### Task 1: Similar-name team hint

**Files:**
- Modify: `apps/web/src/lib/services/historical-import/historical-import.ts` (`TeamSuggestionReason`, `SourceTeamPreview`, `suggestTeam`, preview mapping ~1052)
- Modify: `apps/web/src/app/(app)/league/admin/import/ImportWizardClient.tsx` (`TEAM_SUGGESTION_REASON_LABELS`, `TeamsStep`)
- Test: `apps/web/src/lib/services/historical-import/__tests__/historical-import.test.ts`, `apps/web/src/app/(app)/league/admin/import/__tests__/ImportWizardClient.test.tsx`

**Interfaces:**
- Produces: `TeamSuggestionReason = 'earlier_import' | 'same_name' | 'none'`; `SourceTeamPreview.similarTeam: ImportTeamOption | null`.

- [ ] Service test: rewrite `suggests one clearly similar team` → `offers a clearly similar team as a hint, keeping a new historical team`: source `Comets`, member `Valley Comets` → suggestion `{ kind: 'new_historical', name: 'Comets', abbreviation: null }`, reason `'none'`, `similarTeam` `{ id: TEAM_ID, name: 'Valley Comets', kind: 'team' }`. Same-name test asserts `similarTeam: null`.
- [ ] Run, see it fail; change `suggestTeam` to return `{ suggestion, reason, similarTeam }` (similarTeam only set when it falls through to new historical); drop `'similar_name'`.
- [ ] UI tests: replace `asks the admin to check a similar-name suggestion` with (a) a new-historical row with `similarTeam` shows `Similar to Valley Comets in this league` and clicking `Use it` selects that team; (b) the hint is gone after choosing any team in the select; (c) the "New historical team…" option precedes the Historical teams optgroup.
- [ ] Implement in `TeamsStep`: hint shown when target is `new_historical`, `source.similarTeam` set, and no exact `sameName` warning; move the New option; intro copy says teams that no longer play go under "New historical team" or "Historical teams".
- [ ] Run both test files; commit `feat(import): hint similar teams instead of preselecting them`.

### Task 2: League players in the service

**Files:**
- Modify: `historical-import.ts` (types near `ImportPlayerPreview`, new `loadLeaguePlayers`, `previewImportPlayers`, commit match check ~1271)
- Test: `historical-import.test.ts` (`previewImportPlayers`, `commitHistoricalImport`)

**Interfaces:**
- Produces: `PlayerSuggestionReason = 'earlier_import' | 'same_name' | 'same_name_league'`; `LeaguePlayerOption { playerId: string; label: string }` (label `"First Last #J — Team"`, team = active member app team from roster, else `imported` when known only through imports, else no suffix); `previewImportPlayers` data `{ players, leaguePlayers: LeaguePlayerOption[] }` sorted by last, first name.
- `loadLeaguePlayers(db, leagueId, service, lists: ImportTeamLists): Promise<ServiceResult<Map<string, TeamPlayer & { teamName: string | null; importedOnly: boolean }>>>` — reads `league_players` (league_id, `players(...is_guest_only)`), active `player_team_memberships` of `lists.activeAppTeamIds` (`.in('team_id')`, `is_active`), paged `historical_player_game_stats` for `league_id` (no team filter), paged `player_external_ids` for `service`, then `players` by id for the last two; drops guest-only; logs and returns `failed` on any read error.

- [ ] Tests (each with a fake result keyed by filters): `offers the league's players once, with where they are now`; `suggests the one same-name league player when the team has none` (Zed on a new historical team, league player Zed → `same_name_league`); `suggests an earlier-import link to a league player outside the team`; `leaves out guest-only players`; commit `accepts a match to a league player outside the team's list`; keep `refuses a match to a player who isn't offered` (player in neither list) with message `A matched player isn't in this league.`
- [ ] Run, see them fail; implement loader, suggestion order (link in team ∪ league → team same name → league same name via `findSameNamePlayer` over league players not in the team list → null), and commit check (team offered ∪ league set).
- [ ] Run file green; commit `feat(import): match imported players to anyone in the league`.

### Task 3: League search in the Players step

**Files:**
- Modify: `ImportWizardClient.tsx` (`PlayersStep`, state holding `leaguePlayers`, `PLAYER_SUGGESTION_REASON_LABELS`)
- Test: `ImportWizardClient.test.tsx`

**Interfaces:**
- Consumes: Task 2's `leaguePlayers` and `same_name_league`.

- [ ] Tests: a row whose suggestion is a league player shows that player selected and the label `Same name elsewhere in the league, check it`; choosing `Find another player in the league…` shows a search box; typing `grace` lists `Grace Hopper — Rockets`, clicking it selects her and the commit sends `{ action: 'match', playerId: GRACE }`; a league player already in the row's team options is not listed twice in the select.
- [ ] Implement: select options = team options, then the chosen league player if not among them, then `Find another player in the league…` (sentinel, never stored as a decision), then (new); search input (aria-label `Search the league for {player}`) filters `leaguePlayers` by case-insensitive label substring, first 20 hits as buttons; intro copy mentions the league search.
- [ ] Run; commit `feat(import): search the league when matching an imported player`.

### Task 4: Docs and verification

- [ ] Update CLAUDE.md **HistoricalImport**: players are offered their team's players plus a league-wide search (league players, active rosters of active member teams, players the league's imports know; never guest-only); new suggestion fallback; similar-name teams become a hint, not a suggestion. Fix the spec's line about keeping `similar_name` (it is removed).
- [ ] `pnpm --filter web type-check`, `pnpm --filter web test -- historical-import ImportWizardClient`, `pnpm --filter web lint` all clean.
- [ ] Commit docs; run `coderabbit review --agent --committed --base main -c CLAUDE.md`, fix real findings.

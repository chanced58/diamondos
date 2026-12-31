import type { LeagueHomePromotionBlock, LeagueHomeSponsorAd } from '@baseball/shared';
import type { Database } from '@baseball/database';
import 'server-only';
import * as React from 'react';
import { createClient } from '@/lib/supabase/stateless-client';
import { STAT_CATALOG, memberDisplayName, publicDisplayName, mergeWithThemeDefaults } from '@baseball/shared';
import { formatStat } from './format-stat';
import { type TeamPlayerSnapshot, resolveVisibility } from './load';
import { getStatValue } from './stat-value';
import { loadSeasonView } from './season-view';
import type { SnapshotSource } from '../league-snapshot/aggregate';
import { loadLeagueTeams, type LeagueTeamKind } from './league-teams';
import { loadTeamSponsorAds } from './promotions';

export { teamHref } from './team-href';

// React's request-scoped `cache` (absent outside the Next server runtime, e.g. in jest).
const requestCache: <A extends unknown[], R>(fn: (...args: A) => R) => (...args: A) => R =
  (React as unknown as { cache?: <A extends unknown[], R>(fn: (...args: A) => R) => (...args: A) => R }).cache ??
  ((fn) => fn);

/** The league's teams, read once per request: `generateMetadata` and the page share it. */
const loadLeagueTeamsForRequest = requestCache((leagueId: string) =>
  loadLeagueTeams(
    createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!),
    leagueId,
  ),
);

import { compareStandings, type RankStandingRow } from './standings-order';

export { compareStandings, type RankStandingRow } from './standings-order';

/**
 * Rank a team among every team with a standings row (app and league-owned, keyed by
 * `team_id ?? opponent_team_id`) ordered by `compareStandings`, 1-based. `rank` is null
 * when the team is absent.
 */
export function computeTeamRank(
  standings: RankStandingRow[],
  teamId: string,
): { rank: number | null; total: number } {
  const keyed = standings.filter((r) => r.team_id ?? r.opponent_team_id);
  const sorted = [...keyed].sort(compareStandings);
  const idx = sorted.findIndex((r) => (r.team_id ?? r.opponent_team_id) === teamId);
  return { rank: idx === -1 ? null : idx + 1, total: keyed.length };
}

/** Map case/whitespace-folded team names to team ids (skips null-id rows). */
export function teamIdByName(standings: RankStandingRow[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const r of standings) {
    if (r.team_id && r.team_name) map.set(r.team_name.trim().toLowerCase(), r.team_id);
  }
  return map;
}

/** A roster player's display row. Opted-out public rows carry no numeric data —
 *  it is stripped here so it never reaches the (client) table payload. */
export interface TeamPlayerStatRow {
  playerId: string;
  name: string;
  /** true only for public viewers of an opted-out player. When true, stats/
   *  plateAppearances/inningsPitchedOuts are all null (stripped server-side) and
   *  cells render '—'. */
  optedOut: boolean;
  /** true when innings_pitched_outs > 0 — lets the pitching table include opted-out
   *  pitchers (shown as '—') without exposing the count */
  pitched: boolean;
  plateAppearances: number | null;
  inningsPitchedOuts: number | null;
  stats: unknown;
}

/** Map player snapshot rows to display rows with name masking + opt-out blanking. */
export function toTeamPlayerRows(snap: TeamPlayerSnapshot[], isAuthed: boolean): TeamPlayerStatRow[] {
  return snap.map((r) => {
    const optedOut = !isAuthed && !!r.public_opt_out;
    return {
      playerId: r.player_id,
      name: isAuthed
        ? memberDisplayName({ firstName: r.first_name, lastName: r.last_name })
        : publicDisplayName({ firstName: r.first_name, lastName: r.last_name }),
      optedOut,
      pitched: (r.innings_pitched_outs ?? 0) > 0,
      plateAppearances: optedOut ? null : (r.plate_appearances ?? 0),
      inningsPitchedOuts: optedOut ? null : (r.innings_pitched_outs ?? 0),
      stats: optedOut ? null : r.stats,
    };
  });
}

/** A team-level stat formatted for the stat panel. */
export interface TeamStatItem {
  key: string;
  label: string;
  display: string;
}

/** Build the team-group stat list (catalog order) from a team snapshot `stats` blob. */
export function buildTeamStatList(stats: unknown): TeamStatItem[] {
  return STAT_CATALOG.filter((d) => d.subject === 'team').map((d) => ({
    key: d.key,
    label: d.label,
    display: formatStat(getStatValue(stats, d.field), d.format),
  }));
}

export { TEAM_BATTING_KEYS, TEAM_PITCHING_KEYS } from '../league-stats/columns';

export interface TeamRecord {
  wins: number; losses: number; ties: number; winPct: number;
  runsFor: number; runsAgainst: number;
}

export type TeamStatPageData =
  | { notFound: true }
  | { blocked: true; league: { name: string }; slug: string }
  | {
      ok: true;
      slug: string;
      league: { id: string; name: string };
      theme: ReturnType<typeof mergeWithThemeDefaults>;
      season: string;
      team: { id: string; name: string; logoUrl: string | null };
      kind: LeagueTeamKind;
      /** The season's standings row has at least one game. */
      hasGames: boolean;
      /** false: a league-owned team whose stats are hidden; teamStats and players are then empty. */
      statsShown: boolean;
      record: TeamRecord;
      rank: { rank: number | null; total: number };
      divisionName: string | null;
      teamStats: TeamStatItem[];
      players: TeamPlayerStatRow[];
      /** The team's current sponsor ads; null when none show. */
      sponsorAds: LeagueHomePromotionBlock<LeagueHomeSponsorAd> | null;
      /** When a shown sponsor ad next starts or ends; null when nothing changes. */
      promotionsChangeAt: string | null;
    };

/** Lightweight identity/visibility lookup for team-page metadata (no snapshot reads). */
export async function getTeamMeta(
  slug: string,
  teamId: string,
): Promise<{ leagueName: string; visibility: string; teamName: string } | null> {
  const db = createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const { data: league, error } = await db
    .from('leagues')
    .select('id, name, visibility')
    .eq('slug', slug)
    .maybeSingle();
  if (error) {
    console.error(`[team-page] meta lookup failed slug=${slug}: ${error.message}`);
    return null;
  }
  if (!league) return null;
  // Resolve the name only through this league's own teams, never the global `teams` /
  // `opponent_teams` tables — otherwise a teamId from another league would surface that
  // league's team name in this page's metadata (service role bypasses RLS).
  let teamName = 'Team';
  try {
    teamName = (await loadLeagueTeamsForRequest(league.id)).find((t) => t.id === teamId)?.name || 'Team';
  } catch (err) {
    console.error(`[team-page] meta team lookup failed league=${league.id} team=${teamId}: ${err instanceof Error ? err.message : String(err)}`);
  }
  return {
    leagueName: league.name,
    visibility: league.visibility,
    teamName,
  };
}

/** Whether a team page has anything to show under the hero (games played or player lines). */
export function teamPageHasContent(hasGames: boolean, playerCount: number): boolean {
  return hasGames || playerCount > 0;
}

export async function getTeamStatPageData(
  slug: string,
  teamId: string,
  isAuthed: boolean,
  seasonParam?: string,
): Promise<TeamStatPageData> {
  const db = createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);

  const { data: league, error: leagueErr } = await db
    .from('leagues')
    .select('*')
    .eq('slug', slug)
    .maybeSingle();
  if (leagueErr) {
    console.error(`[team-page] league lookup failed slug=${slug}: ${leagueErr.message}`);
    throw new Error('Failed to load team. Please try again.');
  }
  if (!league) return { notFound: true };
  if (resolveVisibility(league.visibility, isAuthed) === 'blocked') {
    return { blocked: true, league: { name: league.name }, slug };
  }

  const theme = mergeWithThemeDefaults(league.home_theme);

  let season: string;
  let source: SnapshotSource;
  try {
    ({ season, source } = await loadSeasonView(db, league.id, league.current_season, seasonParam));
  } catch (err) {
    // Fail like the snapshot reads: guessing live rows would call a team with
    // only imported rows missing.
    console.error(`[team-page] season list failed league=${league.id}: ${err instanceof Error ? err.message : String(err)}`);
    throw new Error('Failed to load team. Please try again.');
  }

  let leagueTeam;
  try {
    leagueTeam = (await loadLeagueTeamsForRequest(league.id)).find((t) => t.id === teamId);
  } catch (err) {
    console.error(`[team-page] league teams failed league=${league.id}: ${err instanceof Error ? err.message : String(err)}`);
    throw new Error('Failed to load team data. Please try again.');
  }
  // Not one of this league's teams (another league's, historical, a roster record): no page.
  if (!leagueTeam) return { notFound: true };
  const kind = leagueTeam.kind;
  const teamColumn = kind === 'team' ? 'team_id' : 'opponent_team_id';

  // An app team's stats always show; a league-owned team's follow `stats_visible`.
  let statsShown = true;
  let ownedSponsorDisplay: string | null = null;
  if (kind === 'opponent_team') {
    const { data: owned, error: ownedErr } = await db
      .from('opponent_teams')
      .select('stats_visible, sponsor_ads_display')
      .eq('id', teamId)
      .maybeSingle();
    if (ownedErr) {
      console.error(`[team-page] team read failed league=${league.id} team=${teamId}: ${ownedErr.message}`);
      throw new Error('Failed to load team data. Please try again.');
    }
    statsShown = owned?.stats_visible === true;
    ownedSponsorDisplay = owned?.sponsor_ads_display ?? null;
  }
  // The sponsor display, its plan gate and the ads, read alongside the snapshots.
  const loadSponsors = async () => {
    let sponsorDisplay = ownedSponsorDisplay;
    if (kind === 'team') {
      const { data: appTeam, error: appTeamErr } = await db
        .from('teams')
        .select('sponsor_ads_display')
        .eq('id', teamId)
        .maybeSingle();
      if (appTeamErr) {
        console.error(`[team-page] team read failed league=${league.id} team=${teamId}: ${appTeamErr.message}`);
        throw new Error('Failed to load team data. Please try again.');
      }
      sponsorDisplay = appTeam?.sponsor_ads_display ?? null;
    }
    return loadTeamSponsorAds(db, { kind, id: teamId }, sponsorDisplay, new Date());
  };

  // Rows that must not reach the page (hidden stats) are not read at all.
  const [
    { data: standings, error: standingsErr },
    { data: teamRow, error: teamStatErr },
    { data: playerSnap, error: playerErr },
    { sponsorAds, promotionsChangeAt },
  ] = await Promise.all([
    db.from('league_standings_snapshot').select('*').eq('league_id', league.id).eq('season', season).eq('source', source),
    statsShown
      ? db
          .from('league_team_stat_snapshot')
          .select('*')
          .eq('league_id', league.id)
          .eq('season', season)
          .eq('source', source)
          .eq(teamColumn, teamId)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    // The player's line for this team only (a traded player's other team keeps its own).
    statsShown
      ? db
          .from('league_player_stat_snapshot')
          .select('*')
          .eq('league_id', league.id)
          .eq('season', season)
          .eq('source', source)
          .eq('scope', 'team')
          .eq(teamColumn, teamId)
      : Promise.resolve({ data: [], error: null }),
    loadSponsors(),
  ]);
  const snapErr = standingsErr || teamStatErr || playerErr;
  if (snapErr) {
    console.error(`[team-page] snapshot read failed league=${league.id} team=${teamId} season=${season}: ${snapErr.message}`);
    throw new Error('Failed to load team data. Please try again.');
  }

  const allStandings = standings ?? [];
  const standingRow = allStandings.find((r) => (r.team_id ?? r.opponent_team_id) === teamId);
  const players = statsShown ? toTeamPlayerRows(playerSnap ?? [], isAuthed) : [];

  // Resolve division name: the standings row's division, else the member's own (a 0-0 team has no row).
  const divisionId = standingRow?.division_id ?? leagueTeam.divisionId;
  let divisionName: string | null = null;
  if (divisionId) {
    const { data: div, error: divErr } = await db
      .from('league_divisions')
      .select('name')
      .eq('id', divisionId)
      .maybeSingle();
    if (divErr) {
      console.error(
        `[team-page] division lookup failed league=${league.id} division=${divisionId}: ${divErr.message}`,
      );
    }
    divisionName = div?.name ?? null;
  }

  const teamName = leagueTeam.name || standingRow?.team_name || 'Team';
  const record: TeamRecord = {
    wins: standingRow?.wins ?? 0,
    losses: standingRow?.losses ?? 0,
    ties: standingRow?.ties ?? 0,
    winPct: standingRow?.win_pct ?? 0,
    runsFor: standingRow?.runs_for ?? 0,
    runsAgainst: standingRow?.runs_against ?? 0,
  };

  return {
    ok: true,
    slug,
    league: { id: league.id, name: league.name },
    theme,
    season,
    team: { id: teamId, name: teamName, logoUrl: leagueTeam.logoUrl },
    kind,
    hasGames: record.wins + record.losses + record.ties > 0,
    statsShown,
    record,
    rank: computeTeamRank(allStandings, teamId),
    divisionName,
    // No team-stat row (a league-owned team's live snapshot has none) means no panel, not zeros.
    teamStats: statsShown && teamRow ? buildTeamStatList(teamRow.stats ?? {}) : [],
    players,
    sponsorAds,
    promotionsChangeAt,
  };
}

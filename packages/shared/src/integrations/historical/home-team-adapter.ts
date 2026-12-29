/**
 * Home Team Online import adapter.
 *
 * Home Team Online league sites export a season's stats as separate batting
 * and pitching CSVs covering every team in the league:
 *
 *   No,Name,Team,G,PA,AB,R,H,2B,3B,HR,RBI,HBP,BB,SO,SacB,SacF,SB,CS,AVG,OBP,SLG,OPS
 *   No,Name,Team,G,GS,CG,W,L,SV,SVO,INN,BF,H,R,ER,HR,HBP,BB,IBB,SO,WHIP,WP,OBA,ERA
 *
 * Names are "Last, First" (sometimes one word, sometimes with a note such as
 * "(Coach)"), the jersey number may be blank, a team may carry an asterisk, and
 * INN is baseball notation (6.1 = 6⅓). Each file is classified on its own and
 * gets the alias table for its kind, since the two files reuse H, R, HR, BB, SO
 * and HBP with different meanings. Rate columns (AVG, OBP, SLG, OPS, WHIP,
 * OBA, ERA) are never stored: they map to check fields that the importer
 * compares against its own arithmetic, and ERA also fills in a missing ER
 * (`era-basis.ts`).
 *
 * The same adapter reads the single-game files InningLink's game export writes
 * (`home-team-export.ts`): one file with batting and pitching side by side,
 * pitching under distinct headers (HA, RA, BBA, KA, HBPP).
 */
import type {
  HistoricalImportAdapter,
  HistoricalImportFile,
  HistoricalCategory,
  HistoricalStatKind,
  ColumnMapping,
  FieldAliasTable,
  ParsedImportFile,
  ParsedSource,
  SkippedImportFile,
  NormalizedRosterRow,
  NormalizedPlayerGameStatRow,
  NormalizedTeamGameStatRow,
  NormalizedGameScoreRow,
  BattingCounts,
  PitchingCounts,
  FieldingCounts,
  PublishedRates,
  HistoricalSeasonContext,
} from './types';
import { applyMapping, normalizeHeader } from './mapping-engine';
import { cleanSourceName, cleanSourceTeam, parseName } from './player-matching';
import { parseCSVWithLines, csvHeaders, detectFileKind } from './parse';

const IDENTITY_ALIASES: FieldAliasTable = {
  externalPlayerId: ['playerid', 'id'],
  fullName: ['name', 'player', 'playername'],
  firstName: ['first', 'firstname'],
  lastName: ['last', 'lastname'],
  jerseyNumber: ['number', 'jersey', 'uni', 'no', 'num'],
  teamName: ['team', 'teamname'],
  externalGameId: ['gameid'],
  gameDate: ['date', 'gamedate'],
  opponentLabel: ['opponent', 'opp', 'vs'],
};

const FIELDING_ALIASES: FieldAliasTable = {
  fld_po: ['po', 'putouts'],
  fld_a: ['a', 'assists'],
  fld_e: ['e', 'errors'],
};

const BATTING_ALIASES: FieldAliasTable = {
  gamesPlayed: ['gp', 'g', 'gamesplayed'],
  bat_pa: ['pa', 'plateappearances'],
  bat_ab: ['ab', 'atbats'],
  bat_r: ['r', 'runs'],
  bat_h: ['h', 'hits'],
  bat_2b: ['2b', 'doubles'],
  bat_3b: ['3b', 'triples'],
  bat_hr: ['hr', 'homeruns'],
  bat_rbi: ['rbi', 'rbis'],
  bat_bb: ['bb', 'walks'],
  bat_so: ['so', 'k', 'strikeouts'],
  bat_hbp: ['hbp'],
  bat_sf: ['sf', 'sacf', 'sacfly', 'sacrificeflies'],
  bat_sh: ['sh', 'sac', 'sacb', 'sacbunt', 'sacrificehits'],
  bat_sb: ['sb', 'stolenbases'],
  bat_cs: ['cs', 'caughtstealing'],
  check_avg: ['avg', 'ba'],
  check_obp: ['obp'],
  check_slg: ['slg'],
  check_ops: ['ops'],
};

/** Pitching columns that never collide with batting headers. */
const PITCHING_ONLY_ALIASES: FieldAliasTable = {
  pit_gs: ['gs', 'gamesstarted'],
  pit_cg: ['cg', 'completegames'],
  pit_w: ['w', 'wins'],
  pit_l: ['l', 'losses'],
  pit_sv: ['sv', 'saves'],
  pit_svo: ['svo', 'saveopportunities'],
  pit_ip: ['ip', 'inn', 'inningspitched'],
  pit_bf: ['bf', 'tbf', 'battersfaced'],
  pit_pitches: ['pitches', 'np', 'numpitches'],
  pit_strikes: ['strikes'],
  pit_balls: ['balls'],
  pit_er: ['er', 'earnedruns'],
  pit_ibb: ['ibb', 'intentionalwalks'],
  pit_wp: ['wp', 'wildpitches'],
  check_whip: ['whip'],
  check_oba: ['oba', 'baa', 'oppavg'],
  rate_era: ['era'],
};

/** A pitching-only file: H, R, HR, BB, SO, HBP and G are the pitcher's. */
const PITCHING_ALIASES: FieldAliasTable = {
  ...PITCHING_ONLY_ALIASES,
  pit_g: ['g', 'gp', 'app', 'appearances'],
  pit_h: ['h', 'ha', 'hitsallowed'],
  pit_r: ['r', 'ra', 'runsallowed'],
  pit_hr: ['hr', 'hra', 'homerunsallowed'],
  pit_bb: ['bb', 'bba', 'walksallowed'],
  pit_so: ['so', 'k', 'ka', 'kp', 'strikeoutspitching'],
  pit_hbp: ['hbp', 'hb', 'hbpp', 'hitbatters'],
};

/** Batting and pitching in one file: plain headers are batting, pitching uses distinct ones. */
const MIXED_PITCHING_ALIASES: FieldAliasTable = {
  ...PITCHING_ONLY_ALIASES,
  pit_h: ['ha', 'hitsallowed'],
  pit_r: ['ra', 'runsallowed'],
  pit_hr: ['hra', 'homerunsallowed'],
  pit_bb: ['bba', 'walksallowed'],
  pit_so: ['ka', 'kp', 'strikeoutspitching'],
  pit_hbp: ['hbpp', 'hitbatters'],
};

const PLAYER_STAT_ALIASES: Record<HistoricalStatKind, FieldAliasTable> = {
  batting: { ...IDENTITY_ALIASES, ...BATTING_ALIASES, ...FIELDING_ALIASES },
  pitching: { ...IDENTITY_ALIASES, ...PITCHING_ALIASES, ...FIELDING_ALIASES },
  mixed: { ...IDENTITY_ALIASES, ...BATTING_ALIASES, ...MIXED_PITCHING_ALIASES, ...FIELDING_ALIASES },
};

const ROSTER_ALIASES: FieldAliasTable = {
  externalPlayerId: ['playerid', 'id'],
  firstName: ['first', 'firstname'],
  lastName: ['last', 'lastname'],
  fullName: ['name', 'player', 'playername'],
  jerseyNumber: ['number', 'jersey', 'uni', 'no', 'num'],
  primaryPosition: ['position', 'pos', 'primaryposition'],
  bats: ['bats', 'b'],
  throws: ['throws', 't'],
  dateOfBirth: ['dob', 'birthdate', 'birthday', 'dateofbirth'],
  graduationYear: ['gradyear', 'graduationyear', 'class'],
};

const TEAM_STAT_ALIASES: FieldAliasTable = {
  externalGameId: ['gameid'],
  teamName: ['team', 'teamname', 'name'],
  gameDate: ['date', 'gamedate'],
  opponentLabel: ['opponent', 'opp', 'vs'],
  gamesPlayed: ['gp', 'g', 'gamesplayed'],
  wins: ['w', 'wins'],
  losses: ['l', 'losses'],
  ties: ['t', 'ties'],
  runsFor: ['rf', 'runsfor', 'rs', 'runsscored'],
  runsAgainst: ['ra', 'runsagainst'],
  // Standings exports put a team's record in one "W-L" or "W-L-T" column.
  // Win %, GB and Streak are left out: the first two follow from the records,
  // and a streak is only meaningful at the moment the file was exported.
  record: ['record', 'overall', 'wlt'],
  homeRecord: ['home', 'homerecord'],
  awayRecord: ['away', 'road', 'awayrecord'],
  last10Record: ['last10', 'l10'],
};

/** A game-by-game scores file: one row per team per game. */
const GAME_SCORE_ALIASES: FieldAliasTable = {
  externalGameId: ['gameid', 'game', 'gameno', 'gamenumber'],
  gameDate: ['date', 'gamedate'],
  gameTime: ['time', 'gametime', 'starttime'],
  location: ['location', 'field', 'venue', 'park'],
  round: ['round', 'gametype', 'stage'],
  teamName: ['team', 'teamname'],
  opponentLabel: ['opponent', 'opp', 'vs'],
  homeAway: ['homeaway', 'ha', 'side'],
  result: ['result', 'wl', 'outcome'],
  runs: ['runs', 'r', 'score'],
  hits: ['hits', 'h'],
  errors: ['errors', 'e'],
};

/** Record columns stored in `teamStats` as `<prefix>_wins`, `_losses` and `_ties`. */
const SPLIT_RECORDS: [field: string, prefix: string][] = [
  ['homeRecord', 'home'],
  ['awayRecord', 'away'],
  ['last10Record', 'last10'],
];

/** Every field a player-stats column can map to, in mapping-dropdown order. */
const PLAYER_STAT_FIELDS: string[] = Array.from(
  new Set([
    ...Object.keys(IDENTITY_ALIASES),
    ...Object.keys(BATTING_ALIASES),
    'pit_g',
    ...Object.keys(PITCHING_ALIASES),
    ...Object.keys(FIELDING_ALIASES),
  ]),
);

const BATTING_KEYS: (keyof BattingCounts)[] = [
  'pa', 'ab', 'r', 'h', '2b', '3b', 'hr', 'rbi', 'bb', 'so', 'hbp', 'sf', 'sh', 'sb', 'cs',
];
const PITCHING_KEYS: Exclude<keyof PitchingCounts, 'ipOuts'>[] = [
  'g', 'gs', 'cg', 'w', 'l', 'sv', 'svo', 'bf', 'pitches', 'strikes', 'balls',
  'h', 'r', 'er', 'hr', 'bb', 'ibb', 'so', 'hbp', 'wp',
];
const FIELDING_KEYS: (keyof FieldingCounts)[] = ['po', 'a', 'e'];

function coerceInt(value: string | undefined): number | undefined {
  if (value == null || value.trim() === '') return undefined;
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) ? n : undefined;
}

/** Largest value a Postgres smallint (the game score columns) holds. */
const MAX_GAME_COUNT = 32767;

/** A game's runs, hits or errors: blank is null, anything but a whole number 0–32767 is invalid. */
function gameCount(value: string | undefined): number | null | 'invalid' {
  const text = value?.trim() ?? '';
  if (text === '') return null;
  if (!/^\d+$/.test(text)) return 'invalid';
  const n = Number(text);
  return n <= MAX_GAME_COUNT ? n : 'invalid';
}

function coerceDecimal(value: string | undefined): number | undefined {
  if (value == null || value.trim() === '') return undefined;
  const n = Number.parseFloat(value);
  return Number.isFinite(n) ? n : undefined;
}

/** A "W-L" or "W-L-T" record (hyphen or dash); a two-part record has no ties. */
export function parseRecord(
  value: string | undefined,
): { wins: number; losses: number; ties: number } | null {
  const match = value?.trim().match(/^(\d+)\s*[-–—]\s*(\d+)(?:\s*[-–—]\s*(\d+))?$/);
  if (!match) return null;
  return { wins: Number(match[1]), losses: Number(match[2]), ties: match[3] ? Number(match[3]) : 0 };
}

/** Convert an innings-pitched decimal ("5.2" = 5⅔ innings) to outs recorded. */
export function ipToOuts(value: string | undefined): number | undefined {
  if (value == null || value.trim() === '') return undefined;
  const n = Number.parseFloat(value);
  if (!Number.isFinite(n)) return undefined;
  const whole = Math.trunc(n);
  const frac = Math.round((n - whole) * 10); // .1 → 1 out, .2 → 2 outs
  return whole * 3 + (frac === 1 ? 1 : frac === 2 ? 2 : 0);
}

/** YYYY-MM-DD when it names a real calendar day (no 2/30, no month 13), else null. */
function realDate(yyyy: string, mm: string, dd: string): string | null {
  const year = Number(yyyy);
  const month = Number(mm);
  const day = Number(dd);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return `${yyyy}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}`;
}

function normalizeDate(value: string | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  const iso = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) return realDate(iso[1], iso[2], iso[3]);
  // M/D/YYYY or MM/DD/YYYY
  const m = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) {
    const [, mm, dd, yyyy] = m;
    return realDate(yyyy, mm, dd);
  }
  return null;
}

/** 'HH:MM' 24-hour from "19:00", "7:00 PM" or "7:05pm"; null when it can't be read. */
export function parseGameTime(value: string | undefined): string | null {
  const match = value?.trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*([ap]\.?m\.?)?$/i);
  if (!match) return null;
  let hours = Number(match[1]);
  const minutes = Number(match[2]);
  const meridiem = match[3]?.[0].toLowerCase();
  if (minutes > 59) return null;
  if (meridiem) {
    if (hours < 1 || hours > 12) return null;
    hours = (hours % 12) + (meridiem === 'p' ? 12 : 0);
  } else if (hours > 23) {
    return null;
  }
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

function parseHomeAway(value: string | undefined): 'home' | 'away' | null {
  const text = value?.trim().toLowerCase() ?? '';
  if (text === 'home' || text === 'h') return 'home';
  if (text === 'away' || text === 'a' || text === 'visitor' || text === 'visitors' || text === 'v') {
    return 'away';
  }
  return null;
}

function hasAnyAlias(headers: Set<string>, aliases: string[]): boolean {
  return aliases.some((alias) => headers.has(alias));
}

interface FileClass {
  category: HistoricalCategory;
  statKind: HistoricalStatKind | null;
}

function classifyFile(columns: string[]): FileClass | null {
  const h = new Set(columns.map(normalizeHeader));
  const hasBatting = h.has('ab') || h.has('pa');
  const hasPitching =
    h.has('ip') || h.has('inn') || h.has('era') || h.has('whip') || h.has('er');
  const hasName =
    h.has('name') || h.has('player') || h.has('last') || h.has('lastname') || h.has('playername');
  const hasTeam = h.has('team') || h.has('teamname');
  const hasRecord =
    (h.has('w') && h.has('l')) || h.has('wins') || TEAM_STAT_ALIASES.record.some((alias) => h.has(alias));

  if (hasBatting || hasPitching) {
    const statKind: HistoricalStatKind =
      hasBatting && hasPitching ? 'mixed' : hasBatting ? 'batting' : 'pitching';
    return { category: 'player_stats', statKind };
  }
  if (hasTeam && hasRecord) return { category: 'team_stats', statKind: null };
  const hasOpponent = hasAnyAlias(h, GAME_SCORE_ALIASES.opponentLabel);
  const hasRuns =
    hasAnyAlias(h, GAME_SCORE_ALIASES.runs) || hasAnyAlias(h, GAME_SCORE_ALIASES.result);
  if (hasTeam && hasOpponent && hasRuns) return { category: 'game_scores', statKind: null };
  if (hasName) return { category: 'rosters', statKind: null };
  return null;
}

/** First and last name from a mapped row, with any "(Coach)"-style note split off. */
function namesFrom(m: Record<string, string>): {
  firstName: string;
  lastName: string;
  fullName: string;
  note: string | null;
} {
  const full = cleanSourceName(m.fullName ?? '');
  const first = cleanSourceName(m.firstName ?? '');
  const last = cleanSourceName(m.lastName ?? '');
  let firstName = first.name;
  let lastName = last.name;
  if ((!firstName || !lastName) && full.name) {
    const parsed = parseName(full.name);
    firstName = firstName || parsed.first;
    lastName = lastName || parsed.last;
  }
  return {
    firstName,
    lastName,
    fullName: full.name,
    note: full.note ?? last.note ?? first.note,
  };
}

export const homeTeamAdapter: HistoricalImportAdapter = {
  platform: 'home_team',

  aliasesFor(category: HistoricalCategory, statKind: HistoricalStatKind | null): FieldAliasTable {
    if (category === 'rosters') return ROSTER_ALIASES;
    if (category === 'team_stats') return TEAM_STAT_ALIASES;
    if (category === 'game_scores') return GAME_SCORE_ALIASES;
    return PLAYER_STAT_ALIASES[statKind ?? 'mixed'];
  },

  fieldOptions(category: HistoricalCategory): string[] {
    if (category === 'rosters') return Object.keys(ROSTER_ALIASES);
    if (category === 'team_stats') return Object.keys(TEAM_STAT_ALIASES);
    if (category === 'game_scores') return Object.keys(GAME_SCORE_ALIASES);
    return PLAYER_STAT_FIELDS;
  },

  detectAndParse(files: HistoricalImportFile[]): ParsedSource {
    const parsedFiles: ParsedImportFile[] = [];
    const skippedFiles: SkippedImportFile[] = [];

    for (const file of files) {
      if (detectFileKind(file.name, file.bytes) !== 'csv') {
        skippedFiles.push({ fileName: file.name, reason: 'Only CSV files can be imported from this platform.' });
        continue;
      }
      const columns = csvHeaders(file.bytes);
      const fileClass = classifyFile(columns);
      if (!fileClass) {
        skippedFiles.push({
          fileName: file.name,
          reason: 'No batting, pitching, roster, standings or game scores columns were recognized.',
        });
        continue;
      }
      const { rows, lines } = parseCSVWithLines(file.bytes);
      parsedFiles.push({
        fileName: file.name,
        category: fileClass.category,
        statKind: fileClass.statKind,
        columns,
        rows,
        lines,
      });
    }

    return {
      files: parsedFiles,
      skippedFiles,
      detectedCategories: Array.from(new Set(parsedFiles.map((f) => f.category))),
    };
  },

  normalizeRoster(row: Record<string, string>, mapping: ColumnMapping): NormalizedRosterRow | null {
    const m = applyMapping(row, mapping);
    const { firstName, lastName } = namesFrom(m);
    if (!firstName && !lastName) return null;

    return {
      externalPlayerId: m.externalPlayerId || null,
      firstName,
      lastName,
      jerseyNumber: coerceInt(m.jerseyNumber) ?? null,
      primaryPosition: m.primaryPosition || null,
      bats: m.bats || null,
      throws: m.throws || null,
      dateOfBirth: normalizeDate(m.dateOfBirth),
      graduationYear: coerceInt(m.graduationYear) ?? null,
    };
  },

  normalizePlayerStat(
    row: Record<string, string>,
    mapping: ColumnMapping,
    seasonContext: HistoricalSeasonContext,
  ): NormalizedPlayerGameStatRow | null {
    const m = applyMapping(row, mapping);
    const { firstName, lastName, fullName, note } = namesFrom(m);
    const playerName = `${firstName} ${lastName}`.trim() || fullName;
    if (!playerName) return null;

    const batting: BattingCounts = {};
    for (const key of BATTING_KEYS) {
      const v = coerceInt(m[`bat_${key}`]);
      if (v !== undefined) batting[key] = v;
    }
    const pitching: PitchingCounts = {};
    const ipOuts = ipToOuts(m.pit_ip);
    if (ipOuts !== undefined) pitching.ipOuts = ipOuts;
    for (const key of PITCHING_KEYS) {
      const v = coerceInt(m[`pit_${key}`]);
      if (v !== undefined) pitching[key] = v;
    }
    const fielding: FieldingCounts = {};
    for (const key of FIELDING_KEYS) {
      const v = coerceInt(m[`fld_${key}`]);
      if (v !== undefined) fielding[key] = v;
    }
    const published: PublishedRates = {};
    const avg = coerceDecimal(m.check_avg);
    if (avg !== undefined) published.avg = avg;
    const whip = coerceDecimal(m.check_whip);
    if (whip !== undefined) published.whip = whip;
    const obp = coerceDecimal(m.check_obp);
    if (obp !== undefined) published.obp = obp;
    const slg = coerceDecimal(m.check_slg);
    if (slg !== undefined) published.slg = slg;
    const ops = coerceDecimal(m.check_ops);
    if (ops !== undefined) published.ops = ops;
    const oba = coerceDecimal(m.check_oba);
    if (oba !== undefined) published.oba = oba;
    const era = coerceDecimal(m.rate_era);
    if (era !== undefined) published.era = era;

    const team = m.teamName ? cleanSourceTeam(m.teamName) : null;
    const gameDate = normalizeDate(m.gameDate);
    const externalGameId = m.externalGameId || null;

    const result: NormalizedPlayerGameStatRow = {
      externalPlayerId: m.externalPlayerId || null,
      externalGameId,
      playerName,
      firstName,
      lastName,
      nameNote: note,
      jerseyNumber: coerceInt(m.jerseyNumber) ?? null,
      sourceTeam: team?.team || null,
      sourceTeamMarked: team?.marked ?? false,
      seasonYear: seasonContext.seasonYear,
      seasonLabel: seasonContext.seasonLabel,
      gameDate,
      opponentLabel: m.opponentLabel || null,
      isSeasonSummary: !gameDate && !externalGameId,
      gamesPlayed: coerceInt(m.gamesPlayed) ?? null,
    };
    if (Object.keys(batting).length > 0) result.batting = batting;
    if (Object.keys(pitching).length > 0) result.pitching = pitching;
    if (Object.keys(fielding).length > 0) result.fielding = fielding;
    if (Object.keys(published).length > 0) result.published = published;
    return result;
  },

  normalizeTeamStat(
    row: Record<string, string>,
    mapping: ColumnMapping,
    seasonContext: HistoricalSeasonContext,
  ): NormalizedTeamGameStatRow | null {
    const m = applyMapping(row, mapping);
    const teamName = m.teamName ? cleanSourceTeam(m.teamName).team : '';
    if (!teamName) return null;

    const gameDate = normalizeDate(m.gameDate);
    const externalGameId = m.externalGameId || null;

    const normalized: NormalizedTeamGameStatRow = {
      externalGameId,
      teamName,
      seasonYear: seasonContext.seasonYear,
      seasonLabel: seasonContext.seasonLabel,
      gameDate,
      opponentLabel: m.opponentLabel || null,
      isSeasonSummary: !gameDate && !externalGameId,
      gamesPlayed: 1,
    };
    // Separate W, L and T columns win over a combined record.
    const record = parseRecord(m.record);
    const wins = coerceInt(m.wins) ?? record?.wins;
    const losses = coerceInt(m.losses) ?? record?.losses;
    const ties = coerceInt(m.ties) ?? record?.ties;
    const runsFor = coerceInt(m.runsFor);
    const runsAgainst = coerceInt(m.runsAgainst);
    if (wins !== undefined) normalized.wins = wins;
    if (losses !== undefined) normalized.losses = losses;
    if (ties !== undefined) normalized.ties = ties;
    if (runsFor !== undefined) normalized.runsFor = runsFor;
    if (runsAgainst !== undefined) normalized.runsAgainst = runsAgainst;
    // A season line with no games column played every game of its record.
    const recordGames =
      normalized.isSeasonSummary && wins !== undefined && losses !== undefined
        ? wins + losses + (ties ?? 0)
        : undefined;
    normalized.gamesPlayed = coerceInt(m.gamesPlayed) ?? recordGames ?? 1;

    const teamStats: Record<string, number> = {};
    for (const [field, prefix] of SPLIT_RECORDS) {
      const split = parseRecord(m[field]);
      if (!split) continue;
      teamStats[`${prefix}_wins`] = split.wins;
      teamStats[`${prefix}_losses`] = split.losses;
      teamStats[`${prefix}_ties`] = split.ties;
    }
    if (Object.keys(teamStats).length > 0) normalized.teamStats = teamStats;
    return normalized;
  },

  normalizeGameScore(row: Record<string, string>, mapping: ColumnMapping): NormalizedGameScoreRow | null {
    const m = applyMapping(row, mapping);
    const teamName = m.teamName ? cleanSourceTeam(m.teamName).team : '';
    const opponentName = m.opponentLabel ? cleanSourceTeam(m.opponentLabel).team : '';
    if (!teamName || !opponentName) return null;
    const text = (value: string | undefined) => value?.trim() || null;
    const invalidCounts: NonNullable<NormalizedGameScoreRow['invalidCounts']> = [];
    const count = (field: 'runs' | 'hits' | 'errors') => {
      const parsed = gameCount(m[field]);
      if (parsed !== 'invalid') return parsed;
      invalidCounts.push({ field, value: (m[field] ?? '').trim() });
      return null;
    };
    const runs = count('runs');
    const hits = count('hits');
    const errors = count('errors');
    return {
      externalGameId: text(m.externalGameId),
      teamName,
      opponentName,
      gameDate: normalizeDate(m.gameDate),
      gameTime: parseGameTime(m.gameTime),
      location: text(m.location),
      round: text(m.round),
      homeAway: parseHomeAway(m.homeAway),
      result: text(m.result),
      runs,
      hits,
      errors,
      ...(invalidCounts.length > 0 ? { invalidCounts } : {}),
    };
  },
};

/** The adapter for a platform id (only Home Team Online today). */
export function historicalImportAdapterFor(platform: string): HistoricalImportAdapter | null {
  if (platform === 'home_team') return homeTeamAdapter;
  return null;
}

'use client';

import type { FormEvent, JSX } from 'react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  HISTORICAL_IMPORT_PLATFORMS,
  guessSeasonFromFileNames,
  historicalImportPlatformLabel,
  sourceTeamKey,
  type ColumnMapping,
  type HistoricalImportPlatform,
  type PreviewImportInput,
  type ReconcileDecision,
  type SubjectTeam,
} from '@baseball/shared';
import { Button, Card } from '@/components/ui';
import type {
  AnalyzeResult,
  AnalyzedFile,
  CommitResult,
  ImportBatchSummary,
  ImportLeagueOption,
  ImportPlayerPreview,
  ImportTeamOption,
  LeaguePlayerOption,
  PlayerSuggestionReason,
  PreviewResult,
  SourceTeamPreview,
  TeamSuggestionReason,
} from '@/lib/services/historical-import/historical-import';
import {
  analyzeImportAction,
  commitImportAction,
  previewImportAction,
  previewImportPlayersAction,
  rollbackImportAction,
} from './actions';

type Props = {
  /** The league being imported into; null until the admin picks one. */
  leagueId: string | null;
  leagueName: string | null;
  /** The leagues the admin may import into, for the league choice. */
  leagues: ImportLeagueOption[];
  /** This page's path; choosing a league opens `${basePath}?leagueId=…`. */
  basePath: string;
  /** Why the requested league can't be opened, if it can't. */
  leagueError?: string | null;
  teams: ImportTeamOption[];
  historicalTeams: ImportTeamOption[];
  batches: ImportBatchSummary[];
  /** History goes only into a league that has finished setup. */
  setupComplete: boolean;
  backHref: string;
  backLabel: string;
};

/** How a source team lands in the league: already there, or created new. */
type TeamStatus = 'league_team' | 'historical_team' | 'new_team';

type Step = 'upload' | 'columns' | 'teams' | 'players' | 'review' | 'done';
/** A player's decision: the id of the team player they are matched to, or NEW_PLAYER. */
type PlayerDecision = string;
const NEW_PLAYER = 'new';
/** The select entry that opens the league search; never kept as a decision. */
const LEAGUE_SEARCH = '__league_search__';
/** How many league players a search shows. */
const LEAGUE_SEARCH_LIMIT = 20;

/** Under the server action body limit; matches MAX_IMPORT_BYTES on the server. */
const MAX_UPLOAD_BYTES = 900_000;

const STEPS: { id: Step; label: string }[] = [
  { id: 'upload', label: 'Upload' },
  { id: 'columns', label: 'Columns' },
  { id: 'teams', label: 'Teams' },
  { id: 'players', label: 'Players' },
  { id: 'review', label: 'Review' },
  { id: 'done', label: 'Done' },
];

const FIELD_LABELS: Record<string, string> = {
  externalPlayerId: 'Player ID',
  fullName: 'Name',
  firstName: 'First name',
  lastName: 'Last name',
  jerseyNumber: 'Jersey number',
  teamName: 'Team',
  externalGameId: 'Game ID',
  gameDate: 'Game date',
  opponentLabel: 'Opponent',
  gamesPlayed: 'Games played',
  bat_pa: 'Plate appearances',
  bat_ab: 'At-bats',
  bat_r: 'Runs',
  bat_h: 'Hits',
  bat_2b: 'Doubles',
  bat_3b: 'Triples',
  bat_hr: 'Home runs',
  bat_rbi: 'RBI',
  bat_bb: 'Walks',
  bat_so: 'Strikeouts',
  bat_hbp: 'Hit by pitch',
  bat_sf: 'Sacrifice flies',
  bat_sh: 'Sacrifice bunts',
  bat_sb: 'Stolen bases',
  bat_cs: 'Caught stealing',
  check_avg: 'AVG (checked, not stored)',
  check_obp: 'OBP (checked, not stored)',
  check_slg: 'SLG (checked, not stored)',
  check_ops: 'OPS (checked, not stored)',
  pit_g: 'Games pitched',
  pit_gs: 'Games started',
  pit_cg: 'Complete games',
  pit_w: 'Wins',
  pit_l: 'Losses',
  pit_sv: 'Saves',
  pit_svo: 'Save opportunities',
  pit_ip: 'Innings pitched',
  pit_bf: 'Batters faced',
  pit_pitches: 'Pitches',
  pit_strikes: 'Strikes',
  pit_balls: 'Balls',
  pit_h: 'Hits allowed',
  pit_r: 'Runs allowed',
  pit_er: 'Earned runs',
  pit_hr: 'Home runs allowed',
  pit_bb: 'Walks allowed',
  pit_ibb: 'Intentional walks',
  pit_so: 'Strikeouts (pitching)',
  pit_hbp: 'Hit batters',
  pit_wp: 'Wild pitches',
  check_whip: 'WHIP (checked, not stored)',
  check_oba: 'Opponent AVG (checked, not stored)',
  rate_era: 'ERA (fills in ER when missing, else checked)',
  fld_po: 'Putouts',
  fld_a: 'Assists',
  fld_e: 'Errors',
  wins: 'Wins',
  losses: 'Losses',
  ties: 'Ties',
  runsFor: 'Runs for',
  runsAgainst: 'Runs against',
  record: 'Record (W-L or W-L-T)',
  homeRecord: 'Home record',
  awayRecord: 'Away record',
  last10Record: 'Last 10 record',
  primaryPosition: 'Position',
  bats: 'Bats',
  throws: 'Throws',
  dateOfBirth: 'Date of birth',
  graduationYear: 'Graduation year',
  gameTime: 'Time',
  location: 'Location',
  round: 'Round',
  homeAway: 'Home/away',
  result: 'Result',
  runs: 'Runs',
  hits: 'Hits',
  errors: 'Errors',
};

function fieldLabel(field: string): string {
  return FIELD_LABELS[field] ?? field;
}

function fileKindLabel(file: AnalyzedFile): string {
  if (file.category === 'team_stats') return 'Team standings';
  if (file.category === 'game_scores') return 'Game scores';
  if (file.category === 'rosters') return 'Roster';
  if (file.statKind === 'batting') return 'Batting stats';
  if (file.statKind === 'pitching') return 'Pitching stats';
  return 'Batting and pitching stats';
}

/** What the files have for a source team: "3 players · 12 games · marked * in the file". */
function sourceTeamSummary(source: SourceTeamPreview): string {
  const parts = [
    source.players > 0 ? `${source.players} players` : null,
    source.teamRows > 0 ? `${source.teamRows} team rows` : null,
    source.games > 0 ? `${source.games} game${source.games === 1 ? '' : 's'}` : null,
    source.marked ? 'marked * in the file' : null,
  ];
  return parts.filter(Boolean).join(' · ');
}

function isImportable(file: AnalyzedFile): boolean {
  return file.category !== 'rosters';
}

function targetValue(target: SubjectTeam): string {
  if (target.kind === 'team') return `team:${target.teamId}`;
  if (target.kind === 'opponent') return `opponent:${target.opponentTeamId}`;
  return 'new';
}

/** A league total for the review table; '—' when the files don't report it. */
function totalCell(value: number | null): string {
  return value === null ? '—' : String(value);
}

function inningsFromOuts(outs: number | null): string {
  return outs === null ? '—' : `${Math.floor(outs / 3)}.${outs % 3}`;
}

/** A four-digit season year in range, or null. */
function parseSeasonYear(value: string): number | null {
  if (!/^\d{4}$/.test(value.trim())) return null;
  const year = Number(value.trim());
  return year >= 1900 && year <= 2100 ? year : null;
}

export function ImportWizardClient(props: Props): JSX.Element {
  const { leagueId } = props;
  const router = useRouter();
  const [step, setStep] = useState<Step>('upload');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [platform, setPlatform] = useState<HistoricalImportPlatform>(HISTORICAL_IMPORT_PLATFORMS[0].id);
  const [files, setFiles] = useState<File[]>([]);
  const [analysis, setAnalysis] = useState<AnalyzeResult | null>(null);
  const [included, setIncluded] = useState<Set<string>>(new Set());
  const [mappings, setMappings] = useState<Record<string, ColumnMapping>>({});
  const [seasonYear, setSeasonYear] = useState('');
  const [seasonLabel, setSeasonLabel] = useState('');
  /** Whether the admin typed the year or name; untouched ones follow the file names. */
  const [seasonEdited, setSeasonEdited] = useState({ year: false, label: false });

  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [teamTargets, setTeamTargets] = useState<Record<string, SubjectTeam>>({});
  /** Teams whose name and destination the admin has confirmed. */
  const [teamConfirmed, setTeamConfirmed] = useState<Record<string, boolean>>({});
  /** Built from the confirmed teams, each time the admin leaves the Teams step. */
  const [players, setPlayers] = useState<ImportPlayerPreview[]>([]);
  /** Every player the league knows, for matching a player outside their team's list. */
  const [leaguePlayers, setLeaguePlayers] = useState<LeaguePlayerOption[]>([]);
  /** The team choices the shown players were built from; unchanged teams keep the admin's player choices. */
  const [playersTeamKey, setPlayersTeamKey] = useState<string | null>(null);
  const [decisions, setDecisions] = useState<Record<string, PlayerDecision>>({});
  const [result, setResult] = useState<CommitResult | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** What the shown preview was built from; commit sends exactly this. */
  const [previewRequest, setPreviewRequest] = useState<PreviewImportInput | null>(null);
  /** Bumped by Start over, so a response to an abandoned request is dropped. */
  const generation = useRef(0);

  const leagueReady = leagueId !== null && props.setupComplete;

  function seasonContext(): { seasonYear: number; seasonLabel: string } | null {
    const year = parseSeasonYear(seasonYear);
    const label = seasonLabel.trim();
    if (year === null || !label) return null;
    return { seasonYear: year, seasonLabel: label };
  }

  function chooseFiles(chosen: File[]) {
    setFiles(chosen);
    // Fill the season from names like "MSBL_Summer_2009_Batting.csv", never over
    // what the admin typed; a guess from earlier files gives way to the new one.
    const guess = guessSeasonFromFileNames(chosen.map((f) => f.name));
    if (!seasonEdited.year) setSeasonYear(guess.seasonYear ? String(guess.seasonYear) : '');
    if (!seasonEdited.label) setSeasonLabel(guess.seasonLabel ?? '');
  }

  function chooseLeague(id: string) {
    if (!id || id === leagueId) return;
    router.push(`${props.basePath}?leagueId=${encodeURIComponent(id)}`);
  }

  /** Runs a request; null when it threw or Start over abandoned it meanwhile. */
  async function run<T>(work: () => Promise<T>, failure: string): Promise<T | null> {
    const startedIn = generation.current;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const value = await work();
      return generation.current === startedIn ? value : null;
    } catch (err) {
      console.error(`historical import: ${failure}`, { leagueId, err });
      if (generation.current === startedIn) setError(failure);
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function analyze(e: FormEvent) {
    e.preventDefault();
    if (!leagueId || !leagueReady) {
      setError('Choose a league that has finished setup.');
      return;
    }
    if (!seasonContext()) {
      setError('Enter the season year (for example 2009) and the season name (for example Summer 2009).');
      return;
    }
    if (files.length === 0) {
      setError('Choose the CSV files to import.');
      return;
    }
    if (files.reduce((sum, f) => sum + f.size, 0) > MAX_UPLOAD_BYTES) {
      setError('These files are too large to import at once. Upload one season at a time.');
      return;
    }
    const res = await run(async () => {
      const fd = new FormData();
      fd.set('leagueId', leagueId);
      fd.set('sourcePlatform', platform);
      files.forEach((f) => fd.append('files', f));
      return analyzeImportAction(fd);
    }, 'Could not read the files. Please try again.');
    if (!res) return;
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setAnalysis(res.data);
    setIncluded(new Set(res.data.files.filter(isImportable).map((f) => f.fileName)));
    setMappings(Object.fromEntries(res.data.files.map((f) => [f.fileName, f.proposedMapping])));
    setStep('columns');
  }

  async function buildPreview() {
    if (!analysis || !leagueId) return;
    const season = seasonContext();
    if (!season) {
      setError('Enter the season year and name.');
      setStep('upload');
      return;
    }
    if (included.size === 0) {
      setError('Choose at least one file to import.');
      return;
    }
    const request: PreviewImportInput = {
      batchId: analysis.batchId,
      leagueId,
      includedFiles: Array.from(included),
      mappings: pickIncluded(mappings, included),
      seasonContext: season,
    };
    const res = await run(() => previewImportAction(request), 'Could not build the preview. Please try again.');
    if (!res) return;
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setPreviewRequest(request);
    setPreview(res.data);
    setTeamTargets(Object.fromEntries(res.data.sourceTeams.map((t) => [t.key, t.suggestion])));
    setTeamConfirmed({});
    setPlayers([]);
    setLeaguePlayers([]);
    setPlayersTeamKey(null);
    setDecisions({});
    setStep('teams');
  }

  function confirmedTeamMap() {
    return Object.entries(teamTargets).map(([sourceTeamKey, target]) => ({
      sourceTeamKey,
      target,
      confirmed: true as const,
    }));
  }

  /** Who each player can be matched to depends on where their team went, so this runs after Teams. */
  async function loadPlayers() {
    if (!previewRequest) return;
    // Only player stat files have players to match: game scores and standings go straight to review.
    if (preview?.totals.players === 0) {
      setPlayers([]);
      setStep('review');
      return;
    }
    const teamMap = confirmedTeamMap();
    const teamKey = JSON.stringify([...teamMap].sort((a, b) => a.sourceTeamKey.localeCompare(b.sourceTeamKey)));
    if (teamKey === playersTeamKey) {
      setStep('players');
      return;
    }
    const res = await run(
      () => previewImportPlayersAction({ ...previewRequest, teamMap }),
      'Could not load the players. Please try again.',
    );
    if (!res) return;
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setPlayers(res.data.players);
    setLeaguePlayers(res.data.leaguePlayers);
    setPlayersTeamKey(teamKey);
    setDecisions(
      Object.fromEntries(res.data.players.map((p) => [p.externalPlayerId, p.suggestion?.playerId ?? NEW_PLAYER])),
    );
    setStep('players');
  }

  function reconciliation(): ReconcileDecision[] {
    const inLeague = new Set(leaguePlayers.map((p) => p.playerId));
    return players.map((p): ReconcileDecision => {
      const playerId = decisions[p.externalPlayerId];
      return playerId && (p.options.some((o) => o.playerId === playerId) || inLeague.has(playerId))
        ? { action: 'match', externalPlayerId: p.externalPlayerId, playerId }
        : { action: 'create', externalPlayerId: p.externalPlayerId };
    });
  }

  async function commit() {
    if (!preview || !previewRequest) return;
    const missingName = Object.values(teamTargets).some((t) => t.kind === 'new_historical' && !t.name.trim());
    if (missingName) {
      setError('Name every new historical team.');
      setStep('teams');
      return;
    }
    if (preview.sourceTeams.some((t) => !teamConfirmed[t.key])) {
      setError('Confirm every team before importing.');
      setStep('teams');
      return;
    }
    const res = await run(
      () =>
        commitImportAction({
          ...previewRequest,
          teamMap: confirmedTeamMap(),
          reconciliation: reconciliation(),
          statInnings: preview.statInnings,
        }),
      'Could not import. Please try again.',
    );
    if (!res) return;
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setResult(res.data);
    setStep('done');
    router.refresh();
  }

  async function rollback(batchId: string) {
    if (!window.confirm('Remove every stat line and game this import added? Teams it created stay.')) return;
    if (!leagueId) return;
    const res = await run(
      () => rollbackImportAction({ batchId, leagueId }),
      'Could not undo the import. Please try again.',
    );
    if (!res) return;
    if (!res.ok) {
      setError(res.error);
      return;
    }
    // Undoing the import just finished leaves nothing to show as done.
    if (step === 'done' && batchId === analysis?.batchId) {
      startOver();
      setNotice('The import was undone.');
    }
    router.refresh();
  }

  function startOver() {
    generation.current += 1;
    setStep('upload');
    setFiles([]);
    setAnalysis(null);
    setPreview(null);
    setPreviewRequest(null);
    setTeamConfirmed({});
    setPlayers([]);
    setLeaguePlayers([]);
    setPlayersTeamKey(null);
    setDecisions({});
    setResult(null);
    setError(null);
    setNotice(null);
    // Guesses came from the files just cleared; what the admin typed stays.
    if (!seasonEdited.year) setSeasonYear('');
    if (!seasonEdited.label) setSeasonLabel('');
  }

  return (
    <div className="max-w-5xl mx-auto p-6 space-y-6">
      <header className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-gray-900">Import historical data</h1>
          <p className="text-sm text-gray-500">
            Bring a league&apos;s past seasons over from another platform. Imported stats are kept apart from games
            scored in InningLink, and each import can be undone.
          </p>
        </div>
        <Link href={props.backHref} className="text-sm text-blue-600 hover:underline whitespace-nowrap">
          ← {props.backLabel}
        </Link>
      </header>

      <Stepper step={step} />

      {error && (
        <div role="alert" className="bg-red-50 border border-red-200 text-red-700 text-sm rounded px-3 py-2">
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="bg-green-50 border border-green-200 text-green-700 text-sm rounded px-3 py-2">
          {notice}
        </div>
      )}

      {/* The season can only change on the upload step, so it is fixed from here on. */}
      {step !== 'upload' && props.leagueName && (
        <ImportContext leagueName={props.leagueName} seasonLabel={seasonLabel.trim()} seasonYear={seasonYear.trim()} />
      )}

      {step === 'upload' && (
        <UploadStep
          busy={busy}
          leagues={props.leagues}
          leagueId={leagueId}
          leagueName={props.leagueName}
          leagueError={props.leagueError ?? null}
          leagueReady={leagueReady}
          onLeague={chooseLeague}
          seasonYear={seasonYear}
          seasonLabel={seasonLabel}
          onSeasonYear={(value) => {
            setSeasonYear(value);
            setSeasonEdited((prev) => ({ ...prev, year: value.trim() !== '' }));
          }}
          onSeasonLabel={(value) => {
            setSeasonLabel(value);
            setSeasonEdited((prev) => ({ ...prev, label: value.trim() !== '' }));
          }}
          platform={platform}
          onPlatform={setPlatform}
          onFiles={chooseFiles}
          onSubmit={analyze}
        />
      )}

      {step === 'columns' && analysis && (
        <ColumnsStep
          analysis={analysis}
          included={included}
          mappings={mappings}
          busy={busy}
          onToggle={(name) =>
            setIncluded((prev) => {
              const next = new Set(prev);
              if (next.has(name)) next.delete(name);
              else next.add(name);
              return next;
            })
          }
          onSetField={(fileName, column, field) =>
            setMappings((prev) => {
              const fileMap = { ...(prev[fileName] ?? {}) };
              if (field === '') delete fileMap[column];
              else fileMap[column] = field;
              return { ...prev, [fileName]: fileMap };
            })
          }
          onBack={startOver}
          onNext={buildPreview}
        />
      )}

      {step === 'teams' && preview && (
        <TeamsStep
          sourceTeams={preview.sourceTeams}
          teams={props.teams}
          historicalTeams={props.historicalTeams}
          targets={teamTargets}
          confirmed={teamConfirmed}
          onTarget={(key, target) => {
            setTeamTargets((prev) => ({ ...prev, [key]: target }));
            // A changed destination needs confirming again.
            setTeamConfirmed((prev) => ({ ...prev, [key]: false }));
          }}
          onConfirm={(key, value) => setTeamConfirmed((prev) => ({ ...prev, [key]: value }))}
          onConfirmAll={() =>
            setTeamConfirmed(Object.fromEntries(preview.sourceTeams.map((t) => [t.key, true])))
          }
          onBack={() => setStep('columns')}
          onNext={loadPlayers}
          busy={busy}
        />
      )}

      {step === 'players' && preview && (
        <PlayersStep
          players={players}
          leaguePlayers={leaguePlayers}
          decisions={decisions}
          onDecision={(id, action) => setDecisions((prev) => ({ ...prev, [id]: action }))}
          onBack={() => setStep('teams')}
          onNext={() => setStep('review')}
        />
      )}

      {step === 'review' && preview && (
        <ReviewStep
          preview={preview}
          platform={platform}
          leagueName={props.leagueName ?? ''}
          season={
            previewRequest
              ? `${previewRequest.seasonContext.seasonLabel} (${previewRequest.seasonContext.seasonYear})`
              : ''
          }
          teamStatuses={preview.sourceTeams.map((t) => ({
            name: t.name || 'Rows with no team',
            target: teamTargets[t.key] ?? t.suggestion,
            status: teamStatus(teamTargets[t.key] ?? t.suggestion, props.teams),
          }))}
          teams={props.teams}
          historicalTeams={props.historicalTeams}
          fileCount={previewRequest?.includedFiles.length ?? 0}
          matched={reconciliation().filter((d) => d.action === 'match').length}
          newPlayers={reconciliation().filter((d) => d.action === 'create').length}
          newTeams={Object.values(teamTargets).filter((t) => t.kind === 'new_historical').length}
          busy={busy}
          onBack={() => setStep(preview.totals.players === 0 ? 'teams' : 'players')}
          onCommit={commit}
        />
      )}

      {step === 'done' && result && (
        <DoneStep
          result={result}
          busy={busy}
          onUndo={analysis ? () => rollback(analysis.batchId) : undefined}
          onAnother={startOver}
        />
      )}

      <ImportHistory batches={props.batches} busy={busy} onUndo={rollback} />
    </div>
  );
}

function pickIncluded(mappings: Record<string, ColumnMapping>, included: Set<string>): Record<string, ColumnMapping> {
  return Object.fromEntries(Object.entries(mappings).filter(([name]) => included.has(name)));
}

function Stepper({ step }: { step: Step }): JSX.Element {
  const current = STEPS.findIndex((s) => s.id === step);
  return (
    <ol className="flex flex-wrap gap-2 text-xs">
      {STEPS.map((s, i) => (
        <li
          key={s.id}
          aria-current={i === current ? 'step' : undefined}
          className={[
            'px-3 py-1 rounded-full border',
            i === current
              ? 'bg-blue-600 text-white border-blue-600'
              : i < current
                ? 'bg-blue-50 text-blue-700 border-blue-200'
                : 'bg-gray-50 text-gray-400 border-gray-200',
          ].join(' ')}
        >
          {i + 1}. {s.label}
        </li>
      ))}
    </ol>
  );
}

function StepActions(props: {
  onBack?: () => void;
  backLabel?: string;
  onNext: () => void;
  nextLabel: string;
  disabled?: boolean;
  /** Back is held while a request runs, so its answer can't land on a reset wizard. */
  backDisabled?: boolean;
}): JSX.Element {
  return (
    <div className="flex justify-between pt-2">
      {props.onBack ? (
        <Button variant="ghost" onClick={props.onBack} disabled={props.backDisabled}>
          {props.backLabel ?? 'Back'}
        </Button>
      ) : (
        <span />
      )}
      <Button onClick={props.onNext} disabled={props.disabled}>
        {props.nextLabel}
      </Button>
    </div>
  );
}

function UploadStep(props: {
  busy: boolean;
  leagues: ImportLeagueOption[];
  leagueId: string | null;
  leagueName: string | null;
  leagueError: string | null;
  leagueReady: boolean;
  onLeague: (id: string) => void;
  seasonYear: string;
  seasonLabel: string;
  onSeasonYear: (v: string) => void;
  onSeasonLabel: (v: string) => void;
  platform: HistoricalImportPlatform;
  onPlatform: (p: HistoricalImportPlatform) => void;
  onFiles: (files: File[]) => void;
  onSubmit: (e: FormEvent) => void;
}): JSX.Element {
  const info = HISTORICAL_IMPORT_PLATFORMS.find((p) => p.id === props.platform);
  const locked = props.busy || !props.leagueReady;
  return (
    <Card>
      <form onSubmit={props.onSubmit} className="p-6 space-y-5">
        <section className="space-y-1">
          <label htmlFor="import-league" className="block text-sm font-medium text-gray-700">
            Which league is this history for?
          </label>
          {props.leagues.length === 0 ? (
            <p className="text-sm text-gray-500">There are no leagues you can import into.</p>
          ) : (
            <select
              id="import-league"
              value={props.leagueId ?? ''}
              disabled={props.busy}
              onChange={(e) => props.onLeague(e.target.value)}
              className="w-full sm:w-96 text-sm border border-gray-300 rounded-lg px-3 py-2 bg-white"
            >
              {props.leagueId === null && <option value="">Choose a league…</option>}
              {props.leagues.map((league) => (
                <option key={league.id} value={league.id} disabled={!league.setupComplete}>
                  {league.name}
                  {league.setupComplete ? '' : ' (not set up yet)'}
                </option>
              ))}
            </select>
          )}
          {props.leagues.some((league) => !league.setupComplete) && (
            <p className="text-xs text-gray-500">
              Leagues marked “not set up yet” can’t take history until one of their league admins finishes league
              setup.
            </p>
          )}
          {props.leagueError &&<p className="text-sm text-red-700">{props.leagueError}</p>}
          {props.leagueId !== null && !props.leagueReady && (
            <p className="text-sm text-amber-800">
              {props.leagueName ?? 'This league'} hasn&apos;t finished setup. History can only be imported into a
              league that has completed its setup.
            </p>
          )}
        </section>

        <section className="space-y-1">
          <p className="text-sm font-medium text-gray-700">Which season is it?</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="import-season-year" className="block text-xs text-gray-500 mb-1">
                Year
              </label>
              <input
                id="import-season-year"
                inputMode="numeric"
                value={props.seasonYear}
                disabled={locked}
                onChange={(e) => props.onSeasonYear(e.target.value)}
                placeholder="2009"
                maxLength={4}
                className="w-full text-sm border border-gray-300 rounded-lg px-3 py-2"
              />
            </div>
            <div>
              <label htmlFor="import-season-label" className="block text-xs text-gray-500 mb-1">
                Season name
              </label>
              <input
                id="import-season-label"
                value={props.seasonLabel}
                disabled={locked}
                onChange={(e) => props.onSeasonLabel(e.target.value)}
                placeholder="Summer 2009"
                maxLength={60}
                className="w-full text-sm border border-gray-300 rounded-lg px-3 py-2"
              />
            </div>
          </div>
          <p className="text-xs text-gray-500">
            Filled in from the file names when it can be; check it before reading the files.
          </p>
        </section>

        <section className="space-y-1">
          <label htmlFor="import-source-platform" className="block text-sm font-medium text-gray-700">
            Where is the data coming from?
          </label>
          <select
            id="import-source-platform"
            value={props.platform}
            disabled={locked}
            onChange={(e) => props.onPlatform(e.target.value as HistoricalImportPlatform)}
            className="text-sm border border-gray-300 rounded-lg px-3 py-2 bg-white"
          >
            {HISTORICAL_IMPORT_PLATFORMS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </section>

        <section className="space-y-1">
          <label htmlFor="import-files" className="block text-sm font-medium text-gray-700">
            Files
          </label>
          <input
            id="import-files"
            type="file"
            accept=".csv,text/csv"
            multiple
            disabled={locked}
            onChange={(e) => props.onFiles(Array.from(e.target.files ?? []))}
            className="block w-full text-sm"
          />
          {info && <p className="text-xs text-gray-500">{info.exportHint}</p>}
        </section>

        <Button type="submit" disabled={locked}>
          {props.busy ? 'Reading files…' : 'Read files'}
        </Button>
      </form>
    </Card>
  );
}

/** The league and season an import is for, shown on every step after upload. */
function ImportContext(props: { leagueName: string; seasonLabel: string; seasonYear: string }): JSX.Element {
  return (
    <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm bg-gray-50 border border-gray-200 rounded-lg px-4 py-2">
      <span>
        <span className="text-gray-500">League:</span>{' '}
        <span className="font-medium text-gray-900">{props.leagueName}</span>
      </span>
      <span>
        <span className="text-gray-500">Season:</span>{' '}
        <span className="font-medium text-gray-900">
          {props.seasonLabel} ({props.seasonYear})
        </span>
      </span>
    </div>
  );
}

function ColumnsStep(props: {
  analysis: AnalyzeResult;
  included: Set<string>;
  mappings: Record<string, ColumnMapping>;
  busy: boolean;
  onToggle: (fileName: string) => void;
  onSetField: (fileName: string, column: string, field: string) => void;
  onBack: () => void;
  onNext: () => void;
}): JSX.Element {
  const { analysis } = props;
  return (
    <Card>
      <div className="p-6 space-y-6">
        {analysis.skippedFiles.length > 0 && (
          <ul className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded px-3 py-2 space-y-1">
            {analysis.skippedFiles.map((f) => (
              <li key={f.fileName}>
                <span className="font-medium">{f.fileName}</span> was skipped: {f.reason}
              </li>
            ))}
          </ul>
        )}

        {analysis.files.map((file) => (
          <FileMapping
            key={file.fileName}
            file={file}
            included={props.included.has(file.fileName)}
            mapping={props.mappings[file.fileName] ?? {}}
            fieldOptions={analysis.fieldOptions[file.category] ?? []}
            busy={props.busy}
            onToggle={() => props.onToggle(file.fileName)}
            onSetField={(column, field) => props.onSetField(file.fileName, column, field)}
          />
        ))}

        <StepActions
          onBack={props.onBack}
          backLabel="Start over"
          onNext={props.onNext}
          nextLabel={props.busy ? 'Checking…' : 'Continue'}
          disabled={props.busy || props.included.size === 0}
          backDisabled={props.busy}
        />
      </div>
    </Card>
  );
}

function FileMapping(props: {
  file: AnalyzedFile;
  included: boolean;
  mapping: ColumnMapping;
  fieldOptions: string[];
  busy: boolean;
  onToggle: () => void;
  onSetField: (column: string, field: string) => void;
}): JSX.Element {
  const { file } = props;
  const idPrefix = useId();
  const importable = isImportable(file);
  const sample = file.sampleRows[0] ?? {};
  return (
    <section className="border-t border-gray-200 pt-4">
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={props.included}
          disabled={!importable || props.busy}
          onChange={props.onToggle}
        />
        <span className="font-medium text-gray-900">{file.fileName}</span>
        <span className="text-xs text-gray-500">
          {fileKindLabel(file)} · {file.rowCount} rows
        </span>
      </label>
      {!importable && (
        <p className="text-xs text-gray-500 mt-1">
          Roster files aren&apos;t imported yet. Players come from the stats files.
        </p>
      )}
      {importable && props.included && (
        <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2">
          {file.columns.map((column, columnIndex) => {
            const selectId = `${idPrefix}-column-${columnIndex}`;
            return (
              <div key={column} className="flex items-center gap-2 text-sm">
                <label htmlFor={selectId} className="w-32 shrink-0 truncate text-gray-700" title={column}>
                  {column}
                  {sample[column] ? <span className="text-gray-400"> ({sample[column]})</span> : null}
                </label>
                <select
                  id={selectId}
                  value={props.mapping[column] ?? ''}
                  disabled={props.busy}
                  onChange={(e) => props.onSetField(column, e.target.value)}
                  className="flex-1 min-w-0 border border-gray-300 rounded px-2 py-1 bg-white"
                >
                  <option value="">Don&apos;t import</option>
                  {props.fieldOptions.map((field) => (
                    <option key={field} value={field}>
                      {fieldLabel(field)}
                    </option>
                  ))}
                </select>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

/** A league member, a historical team or a new one; league-owned opponent teams can be members. */
function teamStatus(target: SubjectTeam, teams: ImportTeamOption[]): TeamStatus {
  if (target.kind === 'team') return 'league_team';
  if (target.kind === 'opponent') {
    return teams.some((t) => t.kind === 'opponent' && t.id === target.opponentTeamId) ? 'league_team' : 'historical_team';
  }
  return 'new_team';
}

/** The target an offered team stands for. */
function optionTarget(option: ImportTeamOption): SubjectTeam {
  return option.kind === 'team'
    ? { kind: 'team', teamId: option.id }
    : { kind: 'opponent', opponentTeamId: option.id };
}

/** Why a team was suggested; shown while the admin keeps the suggestion. */
const TEAM_SUGGESTION_REASON_LABELS: Record<TeamSuggestionReason, string | null> = {
  earlier_import: 'Matched by an earlier import',
  same_name: 'Same name',
  none: null,
};

const TEAM_STATUS_LABELS: Record<TeamStatus, string> = {
  league_team: 'Already in this league',
  historical_team: 'Already a historical team',
  new_team: 'New team, will be created',
};

const TEAM_STATUS_CLASSES: Record<TeamStatus, string> = {
  league_team: 'bg-green-50 text-green-700 border-green-200',
  historical_team: 'bg-blue-50 text-blue-700 border-blue-200',
  new_team: 'bg-amber-50 text-amber-800 border-amber-200',
};

function TeamStatusBadge({ status }: { status: TeamStatus }): JSX.Element {
  return (
    <span className={`inline-block text-xs border rounded-full px-2 py-0.5 ${TEAM_STATUS_CLASSES[status]}`}>
      {TEAM_STATUS_LABELS[status]}
    </span>
  );
}

/** A team already in the league (or a historical team) with this name, if any. */
function existingTeamNamed(
  name: string,
  teams: ImportTeamOption[],
  historicalTeams: ImportTeamOption[],
): { target: SubjectTeam; name: string } | null {
  const key = sourceTeamKey(name);
  if (!key) return null;
  const team = [...teams, ...historicalTeams].find((t) => sourceTeamKey(t.name) === key);
  if (team) return { target: optionTarget(team), name: team.name };
  return null;
}

function TeamsStep(props: {
  sourceTeams: SourceTeamPreview[];
  teams: ImportTeamOption[];
  historicalTeams: ImportTeamOption[];
  targets: Record<string, SubjectTeam>;
  confirmed: Record<string, boolean>;
  onTarget: (key: string, target: SubjectTeam) => void;
  onConfirm: (key: string, value: boolean) => void;
  onConfirmAll: () => void;
  onBack: () => void;
  onNext: () => void;
  /** While the players load, the teams they were built from can't change. */
  busy: boolean;
}): JSX.Element {
  const idPrefix = useId();
  function choose(source: SourceTeamPreview, value: string) {
    if (value === 'new') {
      props.onTarget(source.key, { kind: 'new_historical', name: source.name, abbreviation: null });
      return;
    }
    const [kind, id] = value.split(':');
    props.onTarget(source.key, optionTarget({ id, name: '', kind: kind === 'team' ? 'team' : 'opponent' }));
  }

  const targets = props.sourceTeams.map((source) => props.targets[source.key] ?? source.suggestion);
  const unnamed = targets.some((t) => t.kind === 'new_historical' && !t.name.trim());
  const confirmedCount = props.sourceTeams.filter((t) => props.confirmed[t.key]).length;
  const allConfirmed = confirmedCount === props.sourceTeams.length;
  const existingCount = targets.filter((t) => teamStatus(t, props.teams) === 'league_team').length;

  return (
    <Card>
      <div className="p-6 space-y-4">
        <div>
          <h2 className="font-medium text-gray-900">Confirm the teams ({props.sourceTeams.length})</h2>
          <p className="text-sm text-gray-500">
            Check each team name from the files and where it goes: a team still in this league, or, for a team that
            no longer plays here, a historical team (one you imported before, or a new one). Suggestions come from
            earlier imports or the same name; a similar name is only offered as a hint.{' '}
            {existingCount} of {props.sourceTeams.length} are already in the league.
          </p>
        </div>
        <div className="divide-y divide-gray-100">
          {props.sourceTeams.map((source, teamIndex) => {
            const target = targets[teamIndex];
            const status = teamStatus(target, props.teams);
            const reason =
              targetValue(target) === targetValue(source.suggestion)
                ? TEAM_SUGGESTION_REASON_LABELS[source.suggestionReason]
                : null;
            const selectId = `${idPrefix}-team-${teamIndex}`;
            const confirmId = `${idPrefix}-confirm-${teamIndex}`;
            const sameName =
              target.kind === 'new_historical'
                ? existingTeamNamed(target.name, props.teams, props.historicalTeams)
                : null;
            const similarTeam = target.kind === 'new_historical' && !sameName ? source.similarTeam : null;
            return (
              <div key={source.key} className="py-3 space-y-2">
                <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4">
                  <div className="sm:w-56">
                    <label htmlFor={selectId} className="font-medium text-gray-900">
                      {source.name || 'Rows with no team'}
                    </label>
                    <div className="text-xs text-gray-500">{sourceTeamSummary(source)}</div>
                    <div className="mt-1">
                      <TeamStatusBadge status={status} />
                    </div>
                    {reason && <div className="mt-1 text-xs text-gray-500">{reason}</div>}
                  </div>
                  <div className="flex-1 flex flex-col sm:flex-row gap-2">
                    <select
                      id={selectId}
                      value={targetValue(target)}
                      onChange={(e) => choose(source, e.target.value)}
                      disabled={props.busy}
                      className="flex-1 text-sm border border-gray-300 rounded-lg px-3 py-2 bg-white"
                    >
                      {props.teams.length > 0 && (
                        <optgroup label="Teams in this league">
                          {props.teams.map((t) => (
                            <option key={t.id} value={`${t.kind}:${t.id}`}>
                              {t.name}
                            </option>
                          ))}
                        </optgroup>
                      )}
                      <option value="new">New historical team (no longer in the league)…</option>
                      {props.historicalTeams.length > 0 && (
                        <optgroup label="Historical teams (no longer in the league)">
                          {props.historicalTeams.map((t) => (
                            <option key={t.id} value={`${t.kind}:${t.id}`}>
                              {t.name}
                            </option>
                          ))}
                        </optgroup>
                      )}
                    </select>
                    {target.kind === 'new_historical' && (
                      <input
                        aria-label={`Name for the new historical team for ${source.name || 'rows with no team'}`}
                        value={target.name}
                        maxLength={100}
                        disabled={props.busy}
                        onChange={(e) => props.onTarget(source.key, { ...target, name: e.target.value })}
                        className="flex-1 text-sm border border-gray-300 rounded-lg px-3 py-2"
                      />
                    )}
                  </div>
                  <label htmlFor={confirmId} className="flex items-center gap-2 text-sm text-gray-700 sm:w-32">
                    <input
                      id={confirmId}
                      type="checkbox"
                      checked={props.confirmed[source.key] === true}
                      disabled={props.busy || (target.kind === 'new_historical' && !target.name.trim())}
                      onChange={(e) => props.onConfirm(source.key, e.target.checked)}
                    />
                    Confirmed
                  </label>
                </div>
                {sameName && (
                  <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded px-3 py-2">
                    A team named <span className="font-medium">{sameName.name}</span> is already in this league.{' '}
                    <button
                      type="button"
                      onClick={() => props.onTarget(source.key, sameName.target)}
                      disabled={props.busy}
                      className="underline"
                    >
                      Use it instead
                    </button>{' '}
                    so the league doesn&apos;t get two.
                  </p>
                )}
                {similarTeam && (
                  <SimilarTeamHint
                    team={similarTeam}
                    inLeague={teamStatus(optionTarget(similarTeam), props.teams) === 'league_team'}
                    disabled={props.busy}
                    onUse={() => props.onTarget(source.key, optionTarget(similarTeam))}
                  />
                )}
              </div>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span className="text-gray-600">
            {confirmedCount} of {props.sourceTeams.length} confirmed
          </span>
          <Button variant="ghost" onClick={props.onConfirmAll} disabled={props.busy || unnamed || allConfirmed}>
            Confirm all
          </Button>
        </div>
        <StepActions
          onBack={props.onBack}
          onNext={props.onNext}
          nextLabel="Continue"
          disabled={props.busy || !allConfirmed || unnamed}
          backDisabled={props.busy}
        />
      </div>
    </Card>
  );
}

/** A team whose name is close to a new historical team's: never chosen for the admin, only offered. */
function SimilarTeamHint(props: {
  team: ImportTeamOption;
  inLeague: boolean;
  disabled: boolean;
  onUse: () => void;
}): JSX.Element {
  return (
    <p className="text-sm text-gray-700 bg-gray-50 border border-gray-200 rounded px-3 py-2">
      {props.inLeague ? 'Similar to ' : 'Similar to the historical team '}
      <span className="font-medium">{props.team.name}</span>
      {props.inLeague ? ' in this league. Is it the same team? ' : '. Is it the same team? '}
      <button type="button" onClick={props.onUse} disabled={props.disabled} className="underline">
        Use it
      </button>
    </p>
  );
}

/** The league players a source player may be matched to: the suggestion and any equally good ones. */
/** Why a player was suggested; shown while the admin keeps the suggestion. */
const PLAYER_SUGGESTION_REASON_LABELS: Record<PlayerSuggestionReason, string> = {
  earlier_import: 'Matched by an earlier import',
  same_name: 'Same name, check it',
  same_name_league: 'Same name elsewhere in the league, check it',
};

function PlayersStep(props: {
  players: ImportPlayerPreview[];
  leaguePlayers: LeaguePlayerOption[];
  decisions: Record<string, PlayerDecision>;
  onDecision: (externalPlayerId: string, decision: PlayerDecision) => void;
  onBack: () => void;
  onNext: () => void;
}): JSX.Element {
  const sorted = useMemo(
    () =>
      [...props.players].sort(
        (a, b) => (a.sourceTeam ?? '').localeCompare(b.sourceTeam ?? '') || a.playerName.localeCompare(b.playerName),
      ),
    [props.players],
  );
  const leagueById = useMemo(() => new Map(props.leaguePlayers.map((p) => [p.playerId, p])), [props.leaguePlayers]);
  const withSuggestion = props.players.filter((p) => p.suggestion).length;

  return (
    <Card>
      <div className="p-6 space-y-4">
        <div>
          <h2 className="font-medium text-gray-900">Players ({props.players.length})</h2>
          <p className="text-sm text-gray-500">
            Match each player to a player of the team their team went to (its roster, or players earlier imports put
            on it), or find them anywhere in the league (a player whose old team is gone may be on another team now),
            or choose (new) to create a player record that later seasons&apos; imports will offer.{' '}
            {withSuggestion} of {props.players.length} have a suggested match.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-gray-500 border-b border-gray-200">
                <th className="py-2 pr-3 font-medium">Player</th>
                <th className="py-2 pr-3 font-medium">Team</th>
                <th className="py-2 pr-3 font-medium">Stats</th>
                <th className="py-2 font-medium">Keep as</th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((p) => (
                <PlayerRow
                  key={p.externalPlayerId}
                  player={p}
                  leaguePlayers={props.leaguePlayers}
                  leagueById={leagueById}
                  decision={props.decisions[p.externalPlayerId] ?? NEW_PLAYER}
                  onDecision={(decision) => props.onDecision(p.externalPlayerId, decision)}
                />
              ))}
            </tbody>
          </table>
        </div>
        <StepActions onBack={props.onBack} onNext={props.onNext} nextLabel="Review" />
      </div>
    </Card>
  );
}

function PlayerRow(props: {
  player: ImportPlayerPreview;
  leaguePlayers: LeaguePlayerOption[];
  leagueById: Map<string, LeaguePlayerOption>;
  decision: PlayerDecision;
  onDecision: (decision: PlayerDecision) => void;
}): JSX.Element {
  const { player: p, decision } = props;
  const [searching, setSearching] = useState(false);
  const reason =
    p.suggestion && decision === p.suggestion.playerId ? PLAYER_SUGGESTION_REASON_LABELS[p.suggestion.reason] : null;
  // A league player chosen outside the team's list shows as the select's value.
  const chosenLeaguePlayer = p.options.some((o) => o.playerId === decision) ? null : props.leagueById.get(decision);

  function choose(value: string) {
    if (value === LEAGUE_SEARCH) {
      setSearching(true);
      return;
    }
    setSearching(false);
    props.onDecision(value);
  }

  return (
    <tr className="border-b border-gray-100 align-top">
      <td className="py-2 pr-3 text-gray-900">
        {p.playerName}
        {p.jerseyNumber != null && <span className="text-gray-400"> #{p.jerseyNumber}</span>}
      </td>
      <td className="py-2 pr-3 text-gray-600">{p.sourceTeam ?? '—'}</td>
      <td className="py-2 pr-3 text-gray-600">
        {[p.hasBatting && 'Batting', p.hasPitching && 'Pitching'].filter(Boolean).join(', ')}
      </td>
      <td className="py-2">
        <select
          aria-label={`What to do with ${p.playerName}`}
          value={decision}
          onChange={(e) => choose(e.target.value)}
          className="border border-gray-300 rounded px-2 py-1 bg-white"
        >
          {p.options.map((option) => (
            <option key={option.playerId} value={option.playerId}>
              Match {option.label}
            </option>
          ))}
          {chosenLeaguePlayer && <option value={chosenLeaguePlayer.playerId}>Match {chosenLeaguePlayer.label}</option>}
          <option value={LEAGUE_SEARCH}>Find another player in the league…</option>
          <option value={NEW_PLAYER}>(new)</option>
        </select>
        {reason && <div className="mt-1 text-xs text-gray-500">{reason}</div>}
        {searching && (
          <LeaguePlayerSearch
            playerName={p.playerName}
            leaguePlayers={props.leaguePlayers}
            onPick={choose}
            onClose={() => setSearching(false)}
          />
        )}
      </td>
    </tr>
  );
}

/** Search every player the league knows by name or jersey, as their labels show them. */
function LeaguePlayerSearch(props: {
  playerName: string;
  leaguePlayers: LeaguePlayerOption[];
  onPick: (playerId: string) => void;
  onClose: () => void;
}): JSX.Element {
  const [query, setQuery] = useState('');
  const needle = query.trim().toLowerCase();
  const hits = needle
    ? props.leaguePlayers.filter((p) => p.label.toLowerCase().includes(needle)).slice(0, LEAGUE_SEARCH_LIMIT)
    : [];
  return (
    <div className="mt-2 space-y-1">
      <div className="flex gap-2">
        <input
          aria-label={`Search the league for ${props.playerName}`}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Name or number"
          autoFocus
          className="flex-1 border border-gray-300 rounded px-2 py-1"
        />
        <button type="button" onClick={props.onClose} className="text-xs text-gray-500 underline">
          Close
        </button>
      </div>
      {needle && hits.length === 0 && <p className="text-xs text-gray-500">No players in the league match.</p>}
      {hits.length > 0 && (
        <ul className="border border-gray-200 rounded divide-y divide-gray-100 max-h-48 overflow-y-auto">
          {hits.map((hit) => (
            <li key={hit.playerId}>
              <button
                type="button"
                onClick={() => props.onPick(hit.playerId)}
                className="w-full text-left px-2 py-1 hover:bg-gray-50"
              >
                {hit.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Where a team goes, by name, for the review. */
function targetName(target: SubjectTeam, teams: ImportTeamOption[], historicalTeams: ImportTeamOption[]): string {
  if (target.kind === 'new_historical') return target.name;
  const [kind, id] = target.kind === 'team' ? ['team', target.teamId] : ['opponent', target.opponentTeamId];
  return [...teams, ...historicalTeams].find((t) => t.kind === kind && t.id === id)?.name ?? 'League team';
}

function ReviewStep(props: {
  preview: PreviewResult;
  platform: HistoricalImportPlatform;
  leagueName: string;
  season: string;
  teamStatuses: { name: string; target: SubjectTeam; status: TeamStatus }[];
  teams: ImportTeamOption[];
  historicalTeams: ImportTeamOption[];
  fileCount: number;
  matched: number;
  newPlayers: number;
  newTeams: number;
  busy: boolean;
  onBack: () => void;
  onCommit: () => void;
}): JSX.Element {
  const { preview } = props;
  const warnings = preview.issues.filter((i) => i.severity === 'warning');
  const notes = preview.issues.filter((i) => i.severity === 'note');
  const { totals } = preview;
  const games = preview.gameCounts;
  const gamesBuilt = games.regularSeason + games.playoffs;
  return (
    <Card>
      <div className="p-6 space-y-5">
        <h2 className="font-medium text-gray-900">Review</h2>
        <dl className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-sm">
          <Fact label="League" value={props.leagueName} />
          <Fact label="Season" value={props.season} />
          <Fact label="Source" value={historicalImportPlatformLabel(props.platform)} />
          <Fact label="Files" value={String(props.fileCount)} />
          <Fact label="Teams" value={`${preview.sourceTeams.length}${props.newTeams > 0 ? ` (${props.newTeams} new)` : ''}`} />
          {totals.players > 0 && (
            <Fact label="Players" value={`${totals.players} (${props.matched} matched, ${props.newPlayers} new)`} />
          )}
          {preview.teamLineCount > 0 && <Fact label="Team rows" value={String(preview.teamLineCount)} />}
          {gamesBuilt + games.notPlayed + games.leftOut > 0 && (
            <Fact
              label="Games"
              value={`${gamesBuilt} (${games.regularSeason} regular season, ${games.playoffs} playoffs)`}
            />
          )}
          {games.forfeits > 0 && <Fact label="Forfeits" value={String(games.forfeits)} />}
          {games.notPlayed > 0 && <Fact label="Not played" value={String(games.notPlayed)} />}
          {games.leftOut > 0 && <Fact label="Left out" value={String(games.leftOut)} />}
        </dl>

        {preview.alreadyImportedLines > 0 && (
          <p role="alert" className="text-sm bg-amber-50 border border-amber-200 text-amber-800 rounded px-3 py-2">
            {props.leagueName} already has {preview.alreadyImportedLines} imported stat lines for {props.season}.
            Season lines in these files replace the earlier ones, and a game already imported counts once.
          </p>
        )}
        {preview.ambiguousGames > 0 && (
          <p role="alert" className="text-sm bg-amber-50 border border-amber-200 text-amber-800 rounded px-3 py-2">
            {preview.ambiguousGames} {preview.ambiguousGames === 1 ? 'game in these files has' : 'games in these files have'} no
            game id and match the date and opponent of a game an earlier import of {props.season} already has. Each
            replaces that game&apos;s lines; if they are different games (a doubleheader), add game ids to the files or
            undo the earlier import first.
          </p>
        )}

        <div>
          <h3 className="text-xs font-medium text-gray-500 pb-1">Teams</h3>
          <ul className="text-sm divide-y divide-gray-100 border border-gray-200 rounded-lg">
            {props.teamStatuses.map((team) => (
              <li key={team.name} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <span className="text-gray-900">
                  {team.name}
                  <span className="text-gray-400"> → </span>
                  {targetName(team.target, props.teams, props.historicalTeams)}
                </span>
                <TeamStatusBadge status={team.status} />
              </li>
            ))}
          </ul>
        </div>

        {totals.batters > 0 && totals.pitchers > 0 && (
          <div className="overflow-x-auto">
            <table className="text-sm">
              <caption className="text-left text-xs font-medium text-gray-500 pb-1">League totals</caption>
              <thead>
                <tr className="text-gray-500">
                  <th className="pr-4 text-left font-medium" />
                  <th className="pr-4 text-right font-medium">H</th>
                  <th className="pr-4 text-right font-medium">R</th>
                  <th className="pr-4 text-right font-medium">HR</th>
                  <th className="pr-4 text-right font-medium">BB</th>
                  <th className="pr-4 text-right font-medium">SO</th>
                  <th className="text-right font-medium">IP</th>
                </tr>
              </thead>
              <tbody className="text-gray-700">
                <tr>
                  <th className="pr-4 text-left font-medium">Batters ({totals.batters})</th>
                  <td className="pr-4 text-right">{totalCell(totals.batting.h)}</td>
                  <td className="pr-4 text-right">{totalCell(totals.batting.r)}</td>
                  <td className="pr-4 text-right">{totalCell(totals.batting.hr)}</td>
                  <td className="pr-4 text-right">{totalCell(totals.batting.bb)}</td>
                  <td className="pr-4 text-right">{totalCell(totals.batting.so)}</td>
                  <td className="text-right">—</td>
                </tr>
                <tr>
                  <th className="pr-4 text-left font-medium">Pitchers ({totals.pitchers})</th>
                  <td className="pr-4 text-right">{totalCell(totals.pitching.h)}</td>
                  <td className="pr-4 text-right">{totalCell(totals.pitching.r)}</td>
                  <td className="pr-4 text-right">{totalCell(totals.pitching.hr)}</td>
                  <td className="pr-4 text-right">{totalCell(totals.pitching.bb)}</td>
                  <td className="pr-4 text-right">{totalCell(totals.pitching.so)}</td>
                  <td className="text-right">{inningsFromOuts(totals.pitching.outs)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        )}

        {preview.balanceWarnings.length > 0 && (
          <div className="text-sm bg-amber-50 border border-amber-200 text-amber-800 rounded px-3 py-2 space-y-1">
            <p className="font-medium">Batting and pitching totals don&apos;t match</p>
            <ul className="list-disc pl-5">
              {preview.balanceWarnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
            <p>
              For a whole league they should. A gap usually means the source is missing some pitchers&apos; stats,
              so imported pitching leaders and ERAs will be incomplete. You can still import.
            </p>
          </div>
        )}

        {warnings.length > 0 && (
          <IssueList title={`Check these rows (${warnings.length})`} tone="warning" issues={warnings} />
        )}
        {notes.length > 0 && <IssueList title={`Notes (${notes.length})`} tone="note" issues={notes} />}
        {warnings.length === 0 && (
          <p className="text-sm text-green-700">Every row&apos;s numbers add up.</p>
        )}

        <StepActions
          onBack={props.onBack}
          onNext={props.onCommit}
          nextLabel={props.busy ? 'Importing…' : 'Import'}
          disabled={props.busy}
          backDisabled={props.busy}
        />
      </div>
    </Card>
  );
}

function Fact({ label, value }: { label: string; value: string }): JSX.Element {
  return (
    <div>
      <dt className="text-xs text-gray-500">{label}</dt>
      <dd className="text-gray-900">{value}</dd>
    </div>
  );
}

function IssueList(props: {
  title: string;
  tone: 'warning' | 'note';
  issues: PreviewResult['issues'];
}): JSX.Element {
  const box =
    props.tone === 'warning'
      ? 'bg-amber-50 border-amber-200 text-amber-800'
      : 'bg-gray-50 border-gray-200 text-gray-700';
  return (
    <details open={props.tone === 'warning'} className={`text-sm border rounded px-3 py-2 ${box}`}>
      <summary className="font-medium cursor-pointer">{props.title}</summary>
      <ul className="mt-2 space-y-1 max-h-64 overflow-y-auto">
        {props.issues.map((issue, i) => (
          <li key={`${issue.fileName}-${issue.line}-${i}`}>
            <span className="text-xs opacity-75">
              {issue.fileName}
              {issue.line != null && `, line ${issue.line}`}:
            </span>{' '}
            {issue.message}
          </li>
        ))}
      </ul>
    </details>
  );
}

function DoneStep(props: {
  result: CommitResult;
  busy: boolean;
  onUndo?: () => void;
  onAnother: () => void;
}): JSX.Element {
  const { result } = props;
  return (
    <Card>
      <div className="p-6 space-y-3">
        <h2 className="font-medium text-green-700">Import complete</h2>
        <ul className="text-sm text-gray-700 space-y-1">
          {(result.playerLines > 0 || result.games === 0) && (
            <li>
              {result.playerLines} player stat lines imported, {result.matchedPlayers} on existing players
            </li>
          )}
          {result.teamLines > 0 && <li>{result.teamLines} team rows imported</li>}
          {result.games > 0 && <li>{result.games} games imported</li>}
          {result.playersCreated > 0 && <li>{result.playersCreated} new players created</li>}
          {result.historicalTeamsCreated > 0 && <li>{result.historicalTeamsCreated} historical teams created</li>}
        </ul>
        <div className="flex gap-2 pt-2">
          <Button onClick={props.onAnother}>Import another season</Button>
          {props.onUndo && (
            <Button variant="ghost" onClick={props.onUndo} disabled={props.busy}>
              Undo this import
            </Button>
          )}
        </div>
      </div>
    </Card>
  );
}

const STATUS_LABELS: Record<string, string> = {
  analyzing: 'Uploading',
  previewed: 'Not imported',
  committing: 'Importing',
  completed: 'Imported',
  failed: 'Failed',
  rolled_back: 'Undone',
};

function ImportHistory(props: {
  batches: ImportBatchSummary[];
  busy: boolean;
  onUndo: (batchId: string) => void;
}): JSX.Element | null {
  if (props.batches.length === 0) return null;
  return (
    <Card>
      <div className="p-6">
        <h2 className="font-medium text-gray-900 mb-3">Earlier imports</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-gray-500">
                <th className="py-1 pr-3 font-medium">Files</th>
                <th className="py-1 pr-3 font-medium">Source</th>
                <th className="py-1 pr-3 font-medium">Status</th>
                <th className="py-1 pr-3 font-medium">Lines</th>
                <th className="py-1 pr-3 font-medium">Games</th>
                <th className="py-1 pr-3 font-medium">Date</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {props.batches.map((b) => (
                <tr key={b.id} className="border-t border-gray-100 text-gray-700">
                  <td className="py-1 pr-3 truncate max-w-[240px]" title={b.fileName}>
                    {b.fileName}
                  </td>
                  <td className="py-1 pr-3">{historicalImportPlatformLabel(b.sourcePlatform)}</td>
                  <td className="py-1 pr-3">{STATUS_LABELS[b.status] ?? b.status}</td>
                  <td className="py-1 pr-3">{typeof b.counts.player_lines === 'number' ? b.counts.player_lines : '—'}</td>
                  <td className="py-1 pr-3">{typeof b.counts.games === 'number' ? b.counts.games : '—'}</td>
                  <td className="py-1 pr-3">
                    <LocalDate iso={b.createdAt} />
                  </td>
                  <td className="py-1 text-right">
                    {b.status === 'completed' && (
                      <button
                        type="button"
                        onClick={() => props.onUndo(b.id)}
                        disabled={props.busy}
                        className="text-red-600 hover:underline disabled:opacity-50"
                      >
                        Undo
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </Card>
  );
}

/**
 * A date in the viewer's own time zone. The server renders in UTC, so the
 * local date is filled in after hydration rather than risk a mismatch.
 */
function LocalDate({ iso }: { iso: string }): JSX.Element {
  const [text, setText] = useState(iso.slice(0, 10));
  useEffect(() => {
    setText(new Date(iso).toLocaleDateString());
  }, [iso]);
  return <time dateTime={iso}>{text}</time>;
}

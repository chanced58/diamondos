'use client';

import type { FormEvent, JSX } from 'react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  HISTORICAL_IMPORT_PLATFORMS,
  historicalImportPlatformLabel,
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
  ImportTeamOption,
  PlayerPreview,
  PreviewResult,
  SourceTeamPreview,
} from '@/lib/services/historical-import/historical-import';
import {
  analyzeImportAction,
  commitImportAction,
  previewImportAction,
  rollbackImportAction,
} from './actions';

type Props = {
  leagueId: string;
  leagueName: string;
  teams: ImportTeamOption[];
  historicalTeams: ImportTeamOption[];
  batches: ImportBatchSummary[];
  /** History goes only into a league that has finished setup. */
  setupComplete: boolean;
  backHref: string;
  backLabel: string;
};

type Step = 'upload' | 'columns' | 'teams' | 'players' | 'review' | 'done';
type PlayerAction = 'match' | 'history_only';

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
  fld_po: 'Putouts',
  fld_a: 'Assists',
  fld_e: 'Errors',
  wins: 'Wins',
  losses: 'Losses',
  ties: 'Ties',
  runsFor: 'Runs for',
  runsAgainst: 'Runs against',
  primaryPosition: 'Position',
  bats: 'Bats',
  throws: 'Throws',
  dateOfBirth: 'Date of birth',
  graduationYear: 'Graduation year',
};

function fieldLabel(field: string): string {
  return FIELD_LABELS[field] ?? field;
}

function fileKindLabel(file: AnalyzedFile): string {
  if (file.category === 'team_stats') return 'Team standings';
  if (file.category === 'rosters') return 'Roster';
  if (file.statKind === 'batting') return 'Batting stats';
  if (file.statKind === 'pitching') return 'Pitching stats';
  return 'Batting and pitching stats';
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

  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [teamTargets, setTeamTargets] = useState<Record<string, SubjectTeam>>({});
  const [decisions, setDecisions] = useState<Record<string, PlayerAction>>({});
  const [result, setResult] = useState<CommitResult | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** What the shown preview was built from; commit sends exactly this. */
  const [previewRequest, setPreviewRequest] = useState<PreviewImportInput | null>(null);
  /** Bumped by Start over, so a response to an abandoned request is dropped. */
  const generation = useRef(0);

  function seasonContext(): { seasonYear: number; seasonLabel: string | null } | null {
    const year = parseSeasonYear(seasonYear);
    if (year === null) return null;
    return { seasonYear: year, seasonLabel: seasonLabel.trim() || null };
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
    setSeasonYear(res.data.seasonGuess.seasonYear ? String(res.data.seasonGuess.seasonYear) : '');
    setSeasonLabel(res.data.seasonGuess.seasonLabel ?? '');
    setStep('columns');
  }

  async function buildPreview() {
    if (!analysis) return;
    const season = seasonContext();
    if (!season) {
      setError('Enter the season year (for example 2009).');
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
    setDecisions(
      Object.fromEntries(
        res.data.players.map((p) => [
          p.externalPlayerId,
          p.suggestion?.classification === 'auto' ? 'match' : 'history_only',
        ]),
      ),
    );
    setStep('teams');
  }

  function reconciliation(): ReconcileDecision[] {
    if (!preview) return [];
    return preview.players.map((p): ReconcileDecision =>
      decisions[p.externalPlayerId] === 'match' && p.suggestion
        ? { action: 'match', externalPlayerId: p.externalPlayerId, playerId: p.suggestion.playerId }
        : { action: 'history_only', externalPlayerId: p.externalPlayerId },
    );
  }

  async function commit() {
    if (!preview || !previewRequest) return;
    const missingName = Object.values(teamTargets).some((t) => t.kind === 'new_historical' && !t.name.trim());
    if (missingName) {
      setError('Name every new historical team.');
      setStep('teams');
      return;
    }
    const res = await run(
      () =>
        commitImportAction({
          ...previewRequest,
          teamMap: Object.entries(teamTargets).map(([sourceTeamKey, target]) => ({ sourceTeamKey, target })),
          reconciliation: reconciliation(),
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
    if (!window.confirm('Remove every stat line this import added? Teams it created stay.')) return;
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
    setResult(null);
    setError(null);
    setNotice(null);
  }

  return (
    <div className="max-w-5xl mx-auto p-6 space-y-6">
      <header className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-gray-900">Import historical data</h1>
          <p className="text-sm text-gray-500">
            Bring past seasons into <span className="font-medium text-gray-700">{props.leagueName}</span> from
            another platform. Imported stats are kept apart from games scored in DiamondOS, and each import can be
            undone.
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

      {!props.setupComplete && (
        <Card>
          <div className="p-6 text-sm text-gray-700">
            <p className="font-medium text-gray-900">This league hasn&apos;t finished setup.</p>
            <p className="mt-1">
              History can only be imported into a league that has completed its setup. Finish setting up{' '}
              {props.leagueName}, then come back to import its past seasons.
            </p>
          </div>
        </Card>
      )}

      {props.setupComplete && step === 'upload' && (
        <UploadStep
          busy={busy}
          platform={platform}
          onPlatform={setPlatform}
          onFiles={setFiles}
          onSubmit={analyze}
        />
      )}

      {step === 'columns' && analysis && (
        <ColumnsStep
          analysis={analysis}
          included={included}
          mappings={mappings}
          seasonYear={seasonYear}
          seasonLabel={seasonLabel}
          busy={busy}
          onSeasonYear={setSeasonYear}
          onSeasonLabel={setSeasonLabel}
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
          onTarget={(key, target) => setTeamTargets((prev) => ({ ...prev, [key]: target }))}
          onBack={() => setStep('columns')}
          onNext={() => setStep('players')}
        />
      )}

      {step === 'players' && preview && (
        <PlayersStep
          players={preview.players}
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
          season={
            previewRequest
              ? (previewRequest.seasonContext.seasonLabel ?? String(previewRequest.seasonContext.seasonYear))
              : ''
          }
          fileCount={previewRequest?.includedFiles.length ?? 0}
          matched={Object.values(decisions).filter((d) => d === 'match').length}
          newTeams={Object.values(teamTargets).filter((t) => t.kind === 'new_historical').length}
          busy={busy}
          onBack={() => setStep('players')}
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
  platform: HistoricalImportPlatform;
  onPlatform: (p: HistoricalImportPlatform) => void;
  onFiles: (files: File[]) => void;
  onSubmit: (e: FormEvent) => void;
}): JSX.Element {
  const info = HISTORICAL_IMPORT_PLATFORMS.find((p) => p.id === props.platform);
  return (
    <Card>
      <form onSubmit={props.onSubmit} className="p-6 space-y-4">
        <div>
          <label htmlFor="import-source-platform" className="block text-sm font-medium text-gray-700 mb-1">
            Where is the data coming from?
          </label>
          <select
            id="import-source-platform"
            value={props.platform}
            onChange={(e) => props.onPlatform(e.target.value as HistoricalImportPlatform)}
            className="text-sm border border-gray-300 rounded-lg px-3 py-2 bg-white"
          >
            {HISTORICAL_IMPORT_PLATFORMS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="import-files" className="block text-sm font-medium text-gray-700 mb-1">
            Files
          </label>
          <input
            id="import-files"
            type="file"
            accept=".csv,text/csv"
            multiple
            onChange={(e) => props.onFiles(Array.from(e.target.files ?? []))}
            className="block w-full text-sm"
          />
          {info && <p className="text-xs text-gray-500 mt-1">{info.exportHint}</p>}
        </div>
        <Button type="submit" disabled={props.busy}>
          {props.busy ? 'Reading files…' : 'Read files'}
        </Button>
      </form>
    </Card>
  );
}

function ColumnsStep(props: {
  analysis: AnalyzeResult;
  included: Set<string>;
  mappings: Record<string, ColumnMapping>;
  seasonYear: string;
  seasonLabel: string;
  busy: boolean;
  onSeasonYear: (v: string) => void;
  onSeasonLabel: (v: string) => void;
  onToggle: (fileName: string) => void;
  onSetField: (fileName: string, column: string, field: string) => void;
  onBack: () => void;
  onNext: () => void;
}): JSX.Element {
  const { analysis } = props;
  return (
    <Card>
      <div className="p-6 space-y-6">
        <section className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="import-season-year" className="block text-sm font-medium text-gray-700 mb-1">
              Season year
            </label>
            <input
              id="import-season-year"
              type="number"
              inputMode="numeric"
              value={props.seasonYear}
              disabled={props.busy}
              onChange={(e) => props.onSeasonYear(e.target.value)}
              placeholder="2009"
              className="w-full text-sm border border-gray-300 rounded-lg px-3 py-2"
            />
          </div>
          <div>
            <label htmlFor="import-season-label" className="block text-sm font-medium text-gray-700 mb-1">
              Season name
            </label>
            <input
              id="import-season-label"
              value={props.seasonLabel}
              disabled={props.busy}
              onChange={(e) => props.onSeasonLabel(e.target.value)}
              placeholder="Summer 2009"
              maxLength={60}
              className="w-full text-sm border border-gray-300 rounded-lg px-3 py-2"
            />
          </div>
        </section>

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

function TeamsStep(props: {
  sourceTeams: SourceTeamPreview[];
  teams: ImportTeamOption[];
  historicalTeams: ImportTeamOption[];
  targets: Record<string, SubjectTeam>;
  onTarget: (key: string, target: SubjectTeam) => void;
  onBack: () => void;
  onNext: () => void;
}): JSX.Element {
  const idPrefix = useId();
  function choose(source: SourceTeamPreview, value: string) {
    if (value === 'new') {
      props.onTarget(source.key, { kind: 'new_historical', name: source.name, abbreviation: null });
      return;
    }
    const [kind, id] = value.split(':');
    props.onTarget(
      source.key,
      kind === 'team' ? { kind: 'team', teamId: id } : { kind: 'opponent', opponentTeamId: id },
    );
  }

  return (
    <Card>
      <div className="p-6 space-y-4">
        <div>
          <h2 className="font-medium text-gray-900">Teams in the files ({props.sourceTeams.length})</h2>
          <p className="text-sm text-gray-500">
            Put each team on a team in this league, or keep it as a historical team for a team that no longer
            plays.
          </p>
        </div>
        <div className="divide-y divide-gray-100">
          {props.sourceTeams.map((source, teamIndex) => {
            const target = props.targets[source.key] ?? source.suggestion;
            const selectId = `${idPrefix}-team-${teamIndex}`;
            return (
              <div key={source.key} className="py-3 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4">
                <div className="sm:w-56">
                  <label htmlFor={selectId} className="font-medium text-gray-900">
                    {source.name || 'Rows with no team'}
                  </label>
                  <div className="text-xs text-gray-500">
                    {source.players > 0 && `${source.players} players`}
                    {source.players > 0 && source.teamRows > 0 && ' · '}
                    {source.teamRows > 0 && `${source.teamRows} team rows`}
                    {source.marked && ' · marked * in the file'}
                  </div>
                </div>
                <div className="flex-1 flex flex-col sm:flex-row gap-2">
                  <select
                    id={selectId}
                    value={targetValue(target)}
                    onChange={(e) => choose(source, e.target.value)}
                    className="flex-1 text-sm border border-gray-300 rounded-lg px-3 py-2 bg-white"
                  >
                    {props.teams.length > 0 && (
                      <optgroup label="Teams in this league">
                        {props.teams.map((t) => (
                          <option key={t.id} value={`team:${t.id}`}>
                            {t.name}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {props.historicalTeams.length > 0 && (
                      <optgroup label="Historical teams">
                        {props.historicalTeams.map((t) => (
                          <option key={t.id} value={`opponent:${t.id}`}>
                            {t.name}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    <option value="new">New historical team…</option>
                  </select>
                  {target.kind === 'new_historical' && (
                    <input
                      aria-label={`Name for the new historical team for ${source.name || 'rows with no team'}`}
                      value={target.name}
                      maxLength={100}
                      onChange={(e) => props.onTarget(source.key, { ...target, name: e.target.value })}
                      className="flex-1 text-sm border border-gray-300 rounded-lg px-3 py-2"
                    />
                  )}
                </div>
              </div>
            );
          })}
        </div>
        <StepActions onBack={props.onBack} onNext={props.onNext} nextLabel="Continue" />
      </div>
    </Card>
  );
}

function PlayersStep(props: {
  players: PlayerPreview[];
  decisions: Record<string, PlayerAction>;
  onDecision: (externalPlayerId: string, action: PlayerAction) => void;
  onBack: () => void;
  onNext: () => void;
}): JSX.Element {
  const sorted = useMemo(
    () =>
      [...props.players].sort(
        (a, b) =>
          Number(Boolean(b.suggestion)) - Number(Boolean(a.suggestion)) ||
          (a.sourceTeam ?? '').localeCompare(b.sourceTeam ?? '') ||
          a.playerName.localeCompare(b.playerName),
      ),
    [props.players],
  );
  const withSuggestion = props.players.filter((p) => p.suggestion).length;

  return (
    <Card>
      <div className="p-6 space-y-4">
        <div>
          <h2 className="font-medium text-gray-900">Players ({props.players.length})</h2>
          <p className="text-sm text-gray-500">
            {withSuggestion === 0
              ? 'No matches with players in the league were suggested, so each keeps their stats under the name in the file.'
              : `${withSuggestion} may already be in the league. Match links their stats to that player; history only keeps them under the name in the file, with no player record.`}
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
              {sorted.map((p) => {
                const decision = props.decisions[p.externalPlayerId] ?? 'history_only';
                return (
                  <tr key={p.externalPlayerId} className="border-b border-gray-100 align-top">
                    <td className="py-2 pr-3 text-gray-900">
                      {p.playerName}
                      {p.jerseyNumber != null && <span className="text-gray-400"> #{p.jerseyNumber}</span>}
                    </td>
                    <td className="py-2 pr-3 text-gray-600">{p.sourceTeam ?? '—'}</td>
                    <td className="py-2 pr-3 text-gray-600">
                      {[p.hasBatting && 'Batting', p.hasPitching && 'Pitching'].filter(Boolean).join(', ')}
                    </td>
                    <td className="py-2">
                      {p.suggestion ? (
                        <select
                          aria-label={`What to do with ${p.playerName}`}
                          value={decision}
                          onChange={(e) => props.onDecision(p.externalPlayerId, e.target.value as PlayerAction)}
                          className="border border-gray-300 rounded px-2 py-1 bg-white"
                        >
                          <option value="match">
                            Match {p.suggestion.playerName} ({p.suggestion.reasons.join(', ')})
                          </option>
                          <option value="history_only">History only</option>
                        </select>
                      ) : (
                        <span className="text-gray-500">History only</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <StepActions onBack={props.onBack} onNext={props.onNext} nextLabel="Review" />
      </div>
    </Card>
  );
}

function ReviewStep(props: {
  preview: PreviewResult;
  platform: HistoricalImportPlatform;
  season: string;
  fileCount: number;
  matched: number;
  newTeams: number;
  busy: boolean;
  onBack: () => void;
  onCommit: () => void;
}): JSX.Element {
  const { preview } = props;
  const warnings = preview.issues.filter((i) => i.severity === 'warning');
  const notes = preview.issues.filter((i) => i.severity === 'note');
  const { totals } = preview;
  return (
    <Card>
      <div className="p-6 space-y-5">
        <h2 className="font-medium text-gray-900">Review</h2>
        <dl className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-sm">
          <Fact label="Source" value={historicalImportPlatformLabel(props.platform)} />
          <Fact label="Season" value={props.season} />
          <Fact label="Files" value={String(props.fileCount)} />
          <Fact label="Teams" value={`${preview.sourceTeams.length}${props.newTeams > 0 ? ` (${props.newTeams} new)` : ''}`} />
          <Fact label="Players" value={`${totals.players} (${props.matched} matched)`} />
          {preview.teamLineCount > 0 && <Fact label="Team rows" value={String(preview.teamLineCount)} />}
        </dl>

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
          <li>
            {result.playerLines} player stat lines imported, {result.matchedPlayers} on existing players
          </li>
          {result.teamLines > 0 && <li>{result.teamLines} team rows imported</li>}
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

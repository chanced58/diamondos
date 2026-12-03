'use client';

import type { JSX } from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  MAX_ROSTER_ENTRY_ROWS,
  MAX_ROSTER_FILE_BYTES,
  checkRosterRows,
  isBlankRosterRow,
  parseRosterText,
  type ExistingRosterPlayer,
  type RosterEntryKind,
  type RosterEntryRow,
} from '@baseball/shared';
import { RosterEntryRowFields } from './RosterEntryRowFields';

export type RosterSaveResult = { ok: true } | { ok: false; error: string; playerId?: string };

interface Props {
  kind: RosterEntryKind;
  teamName: string;
  isNewTeam: boolean;
  existing: ExistingRosterPlayer[];
  onSave: (rows: RosterEntryRow[]) => Promise<RosterSaveResult>;
  doneHref: string;
}

type CellField = Exclude<keyof RosterEntryRow, 'id'>;
type Notice = { warnings: string[]; ignored: string[] };

const LIMIT_MESSAGE = `You can add up to ${MAX_ROSTER_ENTRY_ROWS} players at a time.`;
const SIZE_MESSAGE = 'Files can be up to 1 MB.';
const READ_MESSAGE = 'That file could not be read. Try choosing it again.';
const SAVE_FAILED_MESSAGE = 'Something went wrong. Your players are still here. Try again.';
const LEAVE_MESSAGE = 'You have players that are not saved. Leave without saving them?';
const BUTTON = 'text-sm font-medium px-3 py-1.5 rounded-md border border-gray-300 bg-white text-gray-700 hover:bg-gray-50';

const blankRow = (): RosterEntryRow => ({
  id: crypto.randomUUID(),
  firstName: '',
  lastName: '',
  jersey: '',
  position: '',
  bats: '',
  throws: '',
  graduationYear: '',
});

function readFileText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('read failed'));
    reader.readAsText(file);
  });
}

export function RosterEntryTable({ kind, teamName, isNewTeam, existing, onSave, doneHref }: Props): JSX.Element {
  const router = useRouter();
  const [rows, setRows] = useState<RosterEntryRow[]>(() => [blankRow()]);
  const [addAnyway, setAddAnyway] = useState<Set<string>>(new Set());
  const [serverMark, setServerMark] = useState<{ rowId: string; message: string } | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [inputError, setInputError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const saveInFlight = useRef(false);

  const filled = rows.filter((row) => !isBlankRosterRow(row));
  const issues = useMemo(() => checkRosterRows(rows, kind, existing), [rows, kind, existing]);
  const blocked = issues.some(
    (issue) => issue.level === 'error' || (issue.level === 'duplicate_name' && !addAnyway.has(issue.rowId)),
  );
  const unsaved = !saved && filled.length > 0;

  useEffect(() => {
    if (!unsaved) return undefined;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsaved]);

  const forgetRowMarks = (rowId: string, includeAddAnyway: boolean) => {
    setServerMark((mark) => (mark?.rowId === rowId ? null : mark));
    if (!includeAddAnyway) return;
    setAddAnyway((set) => {
      if (!set.has(rowId)) return set;
      const next = new Set(set);
      next.delete(rowId);
      return next;
    });
  };

  const changeCell = (rowId: string, field: CellField, value: string) => {
    setRows((current) => current.map((row) => (row.id === rowId ? { ...row, [field]: value } : row)));
    forgetRowMarks(rowId, field === 'firstName' || field === 'lastName');
  };

  /** Parsed rows replace blank rows and follow the typed ones. Over the limit changes nothing. */
  const applyText = (text: string) => {
    const parsed = parseRosterText(text, kind);
    setInputError(null);
    if (parsed.rows.length === 0) {
      setInputError('No players were found in that text.');
      return;
    }
    if (filled.length + parsed.rows.length > MAX_ROSTER_ENTRY_ROWS) {
      setInputError(LIMIT_MESSAGE);
      return;
    }
    const added = parsed.rows.map((row) => ({ ...row, id: crypto.randomUUID() }));
    setRows([...filled, ...added]);
    setNotice({
      warnings: parsed.warnings.map((warning) => `Row ${filled.length + warning.row}: ${warning.message}`),
      ignored: parsed.ignoredColumns,
    });
  };

  const onPaste = (event: React.ClipboardEvent<HTMLElement>) => {
    const text = event.clipboardData.getData('text');
    const body = text.replace(/\r?\n$/, '');
    if (!/[\t\r\n]/.test(body)) return;
    event.preventDefault();
    applyText(text);
  };

  const onFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.target;
    const file = input.files?.[0];
    if (!file) return;
    if (file.size > MAX_ROSTER_FILE_BYTES) {
      setInputError(SIZE_MESSAGE);
    } else {
      try {
        applyText(await readFileText(file));
      } catch {
        setInputError(READ_MESSAGE);
      }
    }
    input.value = '';
  };

  const removeRow = (rowId: string) => {
    const left = rows.filter((row) => row.id !== rowId);
    setRows(left.length > 0 ? left : [blankRow()]);
    forgetRowMarks(rowId, true);
  };

  const save = async () => {
    if (saveInFlight.current || blocked || filled.length === 0) return;
    saveInFlight.current = true;
    setSaving(true);
    setFormError(null);
    setServerMark(null);
    try {
      const result = await onSave(filled);
      if (result.ok) {
        setSaved(true);
        router.push(doneHref);
        return;
      }
      if (result.playerId && filled.some((row) => row.id === result.playerId)) {
        setServerMark({ rowId: result.playerId, message: result.error });
      } else {
        setFormError(result.error);
      }
    } catch {
      setFormError(SAVE_FAILED_MESSAGE);
    }
    saveInFlight.current = false;
    setSaving(false);
  };

  const leave = () => {
    if (unsaved && !window.confirm(LEAVE_MESSAGE)) return;
    router.push(doneHref);
  };

  const label = filled.length === 1 ? 'Save 1 player' : `Save ${filled.length} players`;
  const disabled = saving || saved;

  return (
    <div className="space-y-4">
      <div className="flex items-baseline justify-between gap-3">
        <h1 className="text-lg font-semibold text-gray-900">Add players to {teamName}</h1>
        {isNewTeam && <span className="text-sm text-gray-500">Step 2 of 2</span>}
      </div>

      <div className="flex flex-wrap items-center gap-3 text-sm text-gray-600">
        <label className={`${BUTTON} cursor-pointer`}>
          Upload CSV
          <input type="file" accept=".csv,text/csv,text/plain" className="sr-only" onChange={onFile} disabled={disabled} />
        </label>
        <span>or paste rows from a spreadsheet into the table</span>
      </div>

      {inputError && <p className="text-sm text-red-600">{inputError}</p>}
      {notice && (notice.warnings.length > 0 || notice.ignored.length > 0) && (
        <div className="rounded-md border border-yellow-100 bg-yellow-50 p-3 text-xs text-yellow-700 space-y-1">
          {notice.warnings.map((warning) => (
            <p key={warning}>{warning}</p>
          ))}
          {notice.ignored.length > 0 && <p>Ignored columns: {notice.ignored.join(', ')}</p>}
          <button type="button" className="font-medium underline" onClick={() => setNotice(null)}>
            Dismiss
          </button>
        </div>
      )}

      <div className="rounded-lg border border-gray-200 bg-white overflow-x-auto">
        <table className="w-full text-left">
          <thead>
            <tr className="text-xs text-gray-500 border-b border-gray-100">
              <th className="p-2 font-medium">First *</th>
              <th className="p-2 font-medium">Last *</th>
              <th className="p-2 font-medium">#</th>
              <th className="p-2 font-medium">Position</th>
              <th className="p-2 font-medium">Bats</th>
              <th className="p-2 font-medium">Throws</th>
              {kind === 'team' && <th className="p-2 font-medium">Grad year</th>}
              <th className="p-2"><span className="sr-only">Remove</span></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <RosterEntryRowFields
                key={row.id}
                row={row}
                number={index + 1}
                kind={kind}
                issues={issues.filter((issue) => issue.rowId === row.id)}
                serverMessage={serverMark?.rowId === row.id ? serverMark.message : null}
                addAnyway={addAnyway.has(row.id)}
                disabled={disabled}
                onChange={(field, value) => changeCell(row.id, field, value)}
                onPaste={onPaste}
                onToggleAddAnyway={(checked) =>
                  setAddAnyway((set) => {
                    const next = new Set(set);
                    if (checked) next.add(row.id);
                    else next.delete(row.id);
                    return next;
                  })
                }
                onRemove={() => removeRow(row.id)}
              />
            ))}
          </tbody>
        </table>
      </div>

      <button
        type="button"
        className="text-sm font-medium text-brand-700 hover:underline disabled:opacity-50"
        disabled={disabled || rows.length >= MAX_ROSTER_ENTRY_ROWS}
        onClick={() => setRows((current) => [...current, blankRow()])}
      >
        Add row
      </button>

      {formError && (
        <p role="alert" className="text-sm text-red-600">
          {formError}
        </p>
      )}

      <div className="flex items-center gap-3">
        <button
          type="button"
          className="text-sm font-medium px-3 py-1.5 rounded-md bg-brand-700 text-white hover:bg-brand-600 disabled:opacity-50"
          disabled={disabled || blocked || filled.length === 0}
          onClick={save}
        >
          {label}
        </button>
        <button type="button" className={BUTTON} disabled={saving} onClick={leave}>
          {isNewTeam ? 'Skip for now' : 'Cancel'}
        </button>
        {blocked && <span className="text-xs text-red-600">Fix the errors above to save.</span>}
      </div>
    </div>
  );
}

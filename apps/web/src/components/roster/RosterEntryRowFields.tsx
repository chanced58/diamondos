'use client';

import type { JSX } from 'react';
import { POSITION_ABBREVIATIONS, PlayerPosition, isBlankRosterRow, type RosterEntryKind, type RosterEntryRow, type RowIssue } from '@baseball/shared';

type CellField = Exclude<keyof RosterEntryRow, 'id'>;

const INPUT = 'w-full rounded-md border border-gray-300 bg-white px-2 py-1 text-sm text-gray-900';

const POSITIONS = Object.values(PlayerPosition).map((value) => ({ value, label: POSITION_ABBREVIATIONS[value] }));
const HANDS = [
  { value: 'right', label: 'Right' },
  { value: 'left', label: 'Left' },
  { value: 'switch', label: 'Switch' },
];

interface Props {
  row: RosterEntryRow;
  number: number;
  /** Prefix for ids that tie a row's inputs to its issue text; stable across server and client render. */
  idPrefix: string;
  kind: RosterEntryKind;
  issues: RowIssue[];
  serverMessage: string | null;
  addAnyway: boolean;
  disabled: boolean;
  onChange: (field: CellField, value: string) => void;
  onPaste: (event: React.ClipboardEvent<HTMLElement>) => void;
  onToggleAddAnyway: (checked: boolean) => void;
  onRemove: () => void;
}

export function RosterEntryRowFields(props: Props): JSX.Element {
  const { row, number, idPrefix, kind, issues, serverMessage, addAnyway, disabled, onChange, onPaste } = props;
  const columns = kind === 'team' ? 8 : 7;
  const issuesId = `${idPrefix}-issues`;
  const invalid = serverMessage !== null || issues.some((issue) => issue.level === 'error');
  const describedBy = issues.length > 0 || serverMessage ? issuesId : undefined;
  const nameRequired = !isBlankRosterRow(row);
  const hasNameClash = issues.some((issue) => issue.level === 'duplicate_name');

  const text = (field: CellField, label: string, inputMode?: 'numeric') => (
    <input
      aria-label={`${label}, row ${number}`}
      aria-invalid={invalid || undefined}
      aria-required={(nameRequired && (field === 'firstName' || field === 'lastName')) || undefined}
      aria-describedby={describedBy}
      className={INPUT}
      value={row[field]}
      inputMode={inputMode}
      disabled={disabled}
      onChange={(event) => onChange(field, event.target.value)}
      onPaste={onPaste}
    />
  );
  const select = (field: CellField, label: string, options: { value: string; label: string }[]) => (
    <select
      aria-label={`${label}, row ${number}`}
      aria-invalid={invalid || undefined}
      aria-describedby={describedBy}
      className={INPUT}
      value={row[field]}
      disabled={disabled}
      onChange={(event) => onChange(field, event.target.value)}
    >
      <option value=""></option>
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );

  return (
    <>
      <tr>
        <td className="p-1 min-w-[7rem]">{text('firstName', 'First name')}</td>
        <td className="p-1 min-w-[7rem]">{text('lastName', 'Last name')}</td>
        <td className="p-1 min-w-[5rem]">{text('jersey', 'Jersey number', kind === 'team' ? 'numeric' : undefined)}</td>
        <td className="p-1 min-w-[5rem]">{select('position', 'Position', POSITIONS)}</td>
        <td className="p-1 min-w-[6rem]">{select('bats', 'Bats', HANDS)}</td>
        <td className="p-1 min-w-[6rem]">
          {select('throws', 'Throws', kind === 'opponent' ? HANDS.filter((hand) => hand.value !== 'switch') : HANDS)}
        </td>
        {kind === 'team' && <td className="p-1 min-w-[6rem]">{text('graduationYear', 'Graduation year', 'numeric')}</td>}
        <td className="p-1">
          <button
            type="button"
            aria-label={`Remove row ${number}`}
            disabled={disabled}
            className="text-xs font-medium text-gray-500 hover:text-red-600 disabled:opacity-50"
            onClick={props.onRemove}
          >
            Remove
          </button>
        </td>
      </tr>
      {(issues.length > 0 || serverMessage) && (
        <tr>
          <td id={issuesId} colSpan={columns} className="px-2 pb-2 text-xs">
            {issues.map((issue) => (
              <p key={issue.message} className={issue.level === 'error' ? 'text-red-600' : 'text-yellow-700'}>
                <span className="font-medium">{issue.level === 'error' ? 'Error: ' : 'Warning: '}</span>
                <span>{issue.message}</span>
              </p>
            ))}
            {serverMessage && (
              <p className="text-red-600">
                <span className="font-medium">Error: </span>
                <span>{serverMessage}</span>
              </p>
            )}
            {hasNameClash && (
              <label className="inline-flex items-center gap-1.5 text-gray-700">
                <input
                  type="checkbox"
                  aria-label={`Add anyway, row ${number}`}
                  checked={addAnyway}
                  disabled={disabled}
                  onChange={(event) => props.onToggleAddAnyway(event.target.checked)}
                />
                Add anyway
              </label>
            )}
          </td>
        </tr>
      )}
    </>
  );
}

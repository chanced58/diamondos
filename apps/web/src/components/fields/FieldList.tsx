'use client';

import type { JSX } from 'react';
import { useState } from 'react';
import type { PlayingField } from '@/lib/services/playing-fields/playing-fields';
import { FieldForm, type FieldFormValues } from './FieldForm';

interface FieldListProps {
  fields: PlayingField[];
  /** Whether the viewer may add, edit and deactivate (league admins); managers read only. */
  canEdit: boolean;
  onCreate: (values: FieldFormValues) => Promise<string | null>;
  onUpdate: (fieldId: string, values: FieldFormValues) => Promise<string | null>;
  onDeactivate: (fieldId: string) => Promise<string | null>;
}

const PRIMARY = 'text-sm font-medium px-3 py-1.5 rounded-md bg-brand-700 text-white hover:bg-brand-600 disabled:opacity-50';
const LINK = 'text-xs font-medium text-brand-700 hover:underline disabled:opacity-50';

export function FieldList({ fields, canEdit, onCreate, onUpdate, onDeactivate }: FieldListProps): JSX.Element {
  const [showInactive, setShowInactive] = useState(false);
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const visible = fields.filter((field) => showInactive || field.isActive);

  /** A save that works clears the list's earlier error, which is about something else. */
  const clearingErrorOnSuccess =
    (save: (values: FieldFormValues) => Promise<string | null>) =>
    async (values: FieldFormValues): Promise<string | null> => {
      const message = await save(values);
      if (!message) setError(null);
      return message;
    };
  const hasInactive = fields.some((field) => !field.isActive);

  async function deactivate(field: PlayingField): Promise<void> {
    if (!confirm(`Deactivate ${field.displayName}? It stays on games already scheduled.`)) return;
    setBusyId(field.id);
    setError(null);
    try {
      const message = await onDeactivate(field.id);
      if (message) setError(message);
    } catch (thrown) {
      console.error('[fields] deactivate failed', thrown);
      setError('Something went wrong. Please try again.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        {hasInactive ? (
          <label className="flex items-center gap-2 text-xs text-gray-600">
            <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
            Show inactive
          </label>
        ) : <span />}
        {canEdit && !adding ? (
          <button type="button" onClick={() => setAdding(true)} className={PRIMARY}>Add field</button>
        ) : null}
      </div>

      {adding ? (
        <FieldForm onSubmit={clearingErrorOnSuccess(onCreate)} onDone={() => setAdding(false)} />
      ) : null}
      {error ? <p role="alert" className="text-sm text-red-600">{error}</p> : null}

      {visible.length === 0 ? (
        <p className="text-sm text-gray-500">No fields yet.</p>
      ) : (
        <div className="rounded-lg border border-gray-200 bg-white overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-gray-500 border-b border-gray-100">
                <th className="px-3 py-2 font-medium">Name</th>
                <th className="px-3 py-2 font-medium">Address</th>
                <th className="px-3 py-2 font-medium">Time zone</th>
                <th className="px-3 py-2 font-medium">Notes</th>
                {canEdit ? <th className="px-3 py-2 font-medium">Edit</th> : null}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {visible.map((field) =>
                editingId === field.id ? (
                  <tr key={field.id}>
                    <td colSpan={5} className="p-3">
                      <FieldForm
                        field={field}
                        onSubmit={clearingErrorOnSuccess((values) => onUpdate(field.id, values))}
                        // Closes only its own editor: a save that finishes after another
                        // field's editor opened leaves that one open.
                        onDone={() =>
                          setEditingId((current) => (current === field.id ? null : current))
                        }
                      />
                    </td>
                  </tr>
                ) : (
                  <tr key={field.id} className={field.isActive ? '' : 'text-gray-400'}>
                    <td className="px-3 py-2 font-medium text-gray-900">
                      {field.displayName}
                      {field.isActive ? null : <span className="ml-2 text-xs font-normal text-gray-500">Inactive</span>}
                    </td>
                    <td className="px-3 py-2 text-gray-700">{field.address ?? '—'}</td>
                    <td className="px-3 py-2 text-gray-700">{field.timeZone}</td>
                    <td className="px-3 py-2 text-gray-700">{field.notes ?? '—'}</td>
                    {canEdit ? (
                      <td className="px-3 py-2 whitespace-nowrap space-x-3">
                        {field.isActive ? (
                          <>
                            <button type="button" onClick={() => setEditingId(field.id)} className={LINK}>Edit</button>
                            <button type="button" disabled={busyId === field.id} onClick={() => void deactivate(field)} className={LINK}>
                              {busyId === field.id ? 'Deactivating…' : 'Deactivate'}
                            </button>
                          </>
                        ) : null}
                      </td>
                    ) : null}
                  </tr>
                ),
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

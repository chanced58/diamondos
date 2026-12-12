'use client';

import { useEffect, useState, type JSX } from 'react';
import { useRouter } from 'next/navigation';
import {
  REGISTRATION_MAX_QUESTIONS,
  REGISTRATION_QUESTION_KINDS,
  type RegistrationQuestion,
  type RegistrationQuestionInput,
  type RegistrationQuestionKind,
} from '@baseball/shared';

const GENERIC_FAILURE = 'Something went wrong. Please try again.';

export const QUESTION_KIND_LABEL: Record<RegistrationQuestionKind, string> = {
  short_text: 'Short answer',
  long_text: 'Paragraph',
  single_choice: 'One choice',
  multi_choice: 'Several choices',
  yes_no: 'Yes / no',
};

const isChoiceKind = (kind: RegistrationQuestionKind): boolean => kind === 'single_choice' || kind === 'multi_choice';

interface DraftQuestion {
  key: string;
  id?: string;
  label: string;
  helpText: string;
  kind: RegistrationQuestionKind;
  optionsText: string;
  required: boolean;
  askAll: boolean;
  leagueIds: string[];
}

let draftCounter = 0;
const nextKey = (): string => `draft-${++draftCounter}`;

function toDraft(question: RegistrationQuestion): DraftQuestion {
  return {
    key: question.id,
    id: question.id,
    label: question.label,
    helpText: question.helpText ?? '',
    kind: question.kind,
    optionsText: question.options.join('\n'),
    required: question.required,
    askAll: question.leagueIds === null || question.leagueIds.length === 0,
    leagueIds: question.leagueIds ?? [],
  };
}

function blankDraft(): DraftQuestion {
  return {
    key: nextKey(),
    label: '',
    helpText: '',
    kind: 'short_text',
    optionsText: '',
    required: false,
    askAll: true,
    leagueIds: [],
  };
}

function optionsOf(draft: DraftQuestion): string[] {
  return draft.optionsText
    .split('\n')
    .map((option) => option.trim())
    .filter((option) => option !== '');
}

function toInput(draft: DraftQuestion, index: number): RegistrationQuestionInput | string {
  const label = draft.label.trim();
  const at = `Question ${index + 1}`;
  if (label === '') return `${at} needs a question.`;
  const options = isChoiceKind(draft.kind) ? optionsOf(draft) : [];
  if (isChoiceKind(draft.kind) && options.length < 2) return `${at} needs at least two options, one per line.`;
  if (!draft.askAll && draft.leagueIds.length === 0) return `${at}: choose at least one league, or ask all leagues.`;
  return {
    ...(draft.id ? { id: draft.id } : {}),
    label,
    helpText: draft.helpText.trim() === '' ? null : draft.helpText.trim(),
    kind: draft.kind,
    options,
    required: draft.required,
    leagueIds: draft.askAll ? null : draft.leagueIds,
  };
}

const inputClass = 'mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900';
const smallButton = 'rounded-lg border border-gray-300 px-2 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50';

/**
 * A period's extra questions (a paid feature), each asked of every league or
 * only chosen ones. Saved whole, in the order shown; existing answers keep the
 * label they were answered under.
 */
export function RegistrationQuestionsEditor({
  periodId,
  leagues,
  questions,
  onSave,
}: {
  periodId: string;
  /** The period's leagues, for "Ask for: chosen leagues". */
  leagues: { id: string; name: string }[];
  questions: RegistrationQuestion[];
  onSave: (input: { periodId: string; questions: RegistrationQuestionInput[] }) => Promise<string | null>;
}): JSX.Element {
  const router = useRouter();
  const [drafts, setDrafts] = useState<DraftQuestion[]>(() => questions.map(toDraft));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  // After a save the server gives the new questions their ids: take them, so a
  // second save edits those questions instead of adding them again.
  const serverSignature = JSON.stringify(questions);
  useEffect(() => {
    setDrafts((JSON.parse(serverSignature) as RegistrationQuestion[]).map(toDraft));
  }, [serverSignature]);

  function update(key: string, patch: Partial<DraftQuestion>): void {
    setSaved(false);
    setDrafts((current) => current.map((d) => (d.key === key ? { ...d, ...patch } : d)));
  }

  function move(index: number, by: -1 | 1): void {
    setSaved(false);
    setDrafts((current) => {
      const next = [...current];
      const [item] = next.splice(index, 1);
      next.splice(index + by, 0, item);
      return next;
    });
  }

  function remove(key: string): void {
    setSaved(false);
    setDrafts((current) => current.filter((d) => d.key !== key));
  }

  function toggleLeague(draft: DraftQuestion, leagueId: string, on: boolean): void {
    const leagueIds = on ? [...draft.leagueIds, leagueId] : draft.leagueIds.filter((id) => id !== leagueId);
    update(draft.key, { leagueIds });
  }

  async function save(): Promise<void> {
    const inputs: RegistrationQuestionInput[] = [];
    for (const [index, draft] of drafts.entries()) {
      const input = toInput(draft, index);
      if (typeof input === 'string') {
        setError(input);
        return;
      }
      inputs.push(input);
    }
    setBusy(true);
    setError(null);
    try {
      const message = await onSave({ periodId, questions: inputs });
      if (message) {
        setError(message);
        return;
      }
      setSaved(true);
      router.refresh();
    } catch (err) {
      console.error('[registration] questions save failed:', err);
      setError(GENERIC_FAILURE);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="registration-questions-heading" className="space-y-4 rounded-lg border border-gray-200 bg-white p-4">
      <div>
        <h2 id="registration-questions-heading" className="text-lg font-bold text-gray-900">
          Questions
        </h2>
        <p className="text-sm text-gray-600">
          Asked of each player after the standard fields. Changing a question keeps earlier answers as they were.
        </p>
      </div>

      {drafts.length === 0 ? <p className="text-sm text-gray-500">No extra questions.</p> : null}
      <ol className="space-y-4">
        {drafts.map((draft, index) => (
          <li key={draft.key} className="space-y-2 rounded-lg border border-gray-200 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-semibold text-gray-900">Question {index + 1}</span>
              <div className="flex gap-1">
                <button type="button" className={smallButton} disabled={busy || index === 0} onClick={() => move(index, -1)}>
                  Move up
                </button>
                <button
                  type="button"
                  className={smallButton}
                  disabled={busy || index === drafts.length - 1}
                  onClick={() => move(index, 1)}
                >
                  Move down
                </button>
                <button type="button" className={smallButton} disabled={busy} onClick={() => remove(draft.key)}>
                  Remove
                </button>
              </div>
            </div>
            <label className="block text-sm font-medium text-gray-700">
              Question
              <input
                maxLength={200}
                value={draft.label}
                onChange={(e) => update(draft.key, { label: e.target.value })}
                className={inputClass}
              />
            </label>
            <label className="block text-sm font-medium text-gray-700">
              Help text (optional)
              <input
                maxLength={300}
                value={draft.helpText}
                onChange={(e) => update(draft.key, { helpText: e.target.value })}
                className={inputClass}
              />
            </label>
            <div className="flex flex-wrap items-end gap-4">
              <label className="text-sm font-medium text-gray-700">
                Answer type
                <select
                  value={draft.kind}
                  onChange={(e) => update(draft.key, { kind: e.target.value as RegistrationQuestionKind })}
                  className={inputClass}
                >
                  {REGISTRATION_QUESTION_KINDS.map((kind) => (
                    <option key={kind} value={kind}>
                      {QUESTION_KIND_LABEL[kind]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex items-center gap-2 text-sm text-gray-800">
                <input
                  type="checkbox"
                  checked={draft.required}
                  onChange={(e) => update(draft.key, { required: e.target.checked })}
                />
                Required
              </label>
            </div>
            {isChoiceKind(draft.kind) ? (
              <label className="block text-sm font-medium text-gray-700">
                Options, one per line
                <textarea
                  rows={3}
                  value={draft.optionsText}
                  onChange={(e) => update(draft.key, { optionsText: e.target.value })}
                  className={inputClass}
                />
              </label>
            ) : null}
            <fieldset className="space-y-1">
              <legend className="text-sm font-medium text-gray-700">Ask for</legend>
              <label className="mr-4 inline-flex items-center gap-2 text-sm text-gray-800">
                <input
                  type="radio"
                  name={`ask-${draft.key}`}
                  checked={draft.askAll}
                  onChange={() => update(draft.key, { askAll: true })}
                />
                All leagues
              </label>
              <label className="inline-flex items-center gap-2 text-sm text-gray-800">
                <input
                  type="radio"
                  name={`ask-${draft.key}`}
                  checked={!draft.askAll}
                  onChange={() => update(draft.key, { askAll: false })}
                />
                Chosen leagues
              </label>
              {draft.askAll ? null : (
                <div className="flex flex-wrap gap-3 pl-1 pt-1">
                  {leagues.map((league) => (
                    <label key={league.id} className="flex items-center gap-2 text-sm text-gray-800">
                      <input
                        type="checkbox"
                        checked={draft.leagueIds.includes(league.id)}
                        onChange={(e) => toggleLeague(draft, league.id, e.target.checked)}
                      />
                      {league.name}
                    </label>
                  ))}
                </div>
              )}
            </fieldset>
          </li>
        ))}
      </ol>

      {error ? (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      ) : null}
      {saved ? <p className="text-sm text-green-700">Saved.</p> : null}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
          disabled={busy || drafts.length >= REGISTRATION_MAX_QUESTIONS}
          onClick={() => {
            setSaved(false);
            setDrafts((current) => [...current, blankDraft()]);
          }}
        >
          Add question
        </button>
        <button
          type="button"
          className="rounded-lg bg-brand-700 px-4 py-2 text-sm font-medium text-white hover:bg-brand-800 disabled:opacity-50"
          disabled={busy}
          onClick={() => void save()}
        >
          {busy ? 'Saving…' : 'Save questions'}
        </button>
      </div>
    </section>
  );
}

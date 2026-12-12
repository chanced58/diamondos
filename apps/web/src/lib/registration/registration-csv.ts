import type { RegistrationAnswer, RegistrationQuestion } from '@baseball/shared';
import type { RegistrationRow } from '@/lib/services/registration/registration-review';

const FIXED_HEADERS = [
  'Status',
  'Waitlisted',
  'Paid',
  'First name',
  'Last name',
  'Birthdate',
  'Age',
  'Gender',
  'Parent first name',
  'Parent last name',
  'Parent email',
  'Parent phone',
  'Emergency contact',
  'Emergency phone',
  'Submitted',
];

/**
 * A value a spreadsheet would run as a formula is shown as text instead: one
 * starting with = + - @, also after leading spaces, or with a tab or carriage
 * return.
 */
function neutralizeFormula(value: string): string {
  return /^(\s*[=+\-@]|[\t\r])/.test(value) ? `'${value}` : value;
}

function cell(value: string): string {
  const safe = neutralizeFormula(value);
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

function answerText(answer: RegistrationAnswer | undefined): string {
  if (!answer) return '';
  if (Array.isArray(answer.value)) return answer.value.join('; ');
  if (typeof answer.value === 'boolean') return answer.value ? 'Yes' : 'No';
  return answer.value;
}

const yesNo = (value: boolean) => (value ? 'Yes' : 'No');

/** An answer column: the answers given to one question under one label. */
interface AnswerColumn {
  questionId: string;
  label: string;
  header: string;
}

const columnKey = (questionId: string, label: string) => JSON.stringify([questionId, label]);

/**
 * The current questions (under their current label), then every other
 * (question, label) pair the registrations' stored answers hold, in the order
 * first seen: a removed question, or an answer given under an older wording. An
 * added column is headed by its stored label, with " (earlier)" when another
 * column already has that header.
 */
function answerColumns(rows: RegistrationRow[], questions: RegistrationQuestion[]): AnswerColumn[] {
  const columns: AnswerColumn[] = questions.map((q) => ({ questionId: q.id, label: q.label, header: q.label }));
  const keys = new Set(columns.map((c) => columnKey(c.questionId, c.label)));
  const headers = new Set([...FIXED_HEADERS, ...columns.map((c) => c.header)]);
  for (const row of rows) {
    for (const answer of row.answers) {
      const key = columnKey(answer.questionId, answer.label);
      if (keys.has(key)) continue;
      keys.add(key);
      let header = headers.has(answer.label) ? `${answer.label} (earlier)` : answer.label;
      for (let n = 2; headers.has(header); n += 1) header = `${answer.label} (earlier ${n})`;
      headers.add(header);
      columns.push({ questionId: answer.questionId, label: answer.label, header });
    }
  }
  return columns;
}

function findAnswer(row: RegistrationRow, column: AnswerColumn): RegistrationAnswer | undefined {
  return row.answers.find((a) => a.questionId === column.questionId && a.label === column.label);
}

/**
 * The registrations as CSV: fixed columns, then one column per question in
 * order, then the stored answers no current question holds (see answerColumns).
 */
export function registrationsCsv(rows: RegistrationRow[], questions: RegistrationQuestion[]): string {
  const columns = answerColumns(rows, questions);
  const lines = [[...FIXED_HEADERS, ...columns.map((c) => c.header)]];
  for (const row of rows) {
    lines.push([
      row.status,
      yesNo(row.waitlisted),
      yesNo(row.paid),
      row.firstName,
      row.lastName,
      row.dateOfBirth,
      String(row.age),
      row.gender ?? '',
      row.parent.firstName,
      row.parent.lastName,
      row.parent.email,
      row.parent.phone,
      row.emergency.name,
      row.emergency.phone,
      row.submittedAt,
      ...columns.map((c) => answerText(findAnswer(row, c))),
    ]);
  }
  return lines.map((line) => line.map(cell).join(',')).join('\n');
}

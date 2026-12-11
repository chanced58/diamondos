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

function findAnswer(row: RegistrationRow, question: RegistrationQuestion): RegistrationAnswer | undefined {
  return (
    row.answers.find((a) => a.questionId === question.id) ?? row.answers.find((a) => a.label === question.label)
  );
}

const yesNo = (value: boolean) => (value ? 'Yes' : 'No');

/** The registrations as CSV: fixed columns, then one column per question in order. */
export function registrationsCsv(rows: RegistrationRow[], questions: RegistrationQuestion[]): string {
  const lines = [[...FIXED_HEADERS, ...questions.map((q) => q.label)]];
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
      ...questions.map((q) => answerText(findAnswer(row, q))),
    ]);
  }
  return lines.map((line) => line.map(cell).join(',')).join('\n');
}

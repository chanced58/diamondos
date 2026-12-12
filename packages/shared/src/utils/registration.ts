/**
 * Rec-league registration: age routing and custom-question answer checking.
 * Pure, no I/O. The zod schemas that use these live in validation/registration.ts.
 */

export const REGISTRATION_MAX_PLAYERS = 6;
export const REGISTRATION_MAX_QUESTIONS = 30;
export const REGISTRATION_QUESTION_KINDS = [
  'short_text',
  'long_text',
  'single_choice',
  'multi_choice',
  'yes_no',
] as const;
export type RegistrationQuestionKind = (typeof REGISTRATION_QUESTION_KINDS)[number];

export interface RegistrationQuestion {
  id: string;
  label: string;
  helpText: string | null;
  kind: RegistrationQuestionKind;
  options: string[];
  required: boolean;
  /** null = asked of every league in the period. */
  leagueIds: string[] | null;
}

export interface RegistrationAnswer {
  questionId: string;
  label: string;
  value: string | string[] | boolean;
}

export interface AgeRange {
  ageMin: number | null;
  ageMax: number | null;
}

/** Longest text answer (after trimming) a question takes. */
export const REGISTRATION_MAX_TEXT_ANSWER_LENGTH = 2000;

/**
 * Largest public registration request body: every player answering every
 * question with the longest text, at 6 bytes a character (a JSON \uXXXX escape,
 * more than any UTF-8 character takes), plus 64 KB for the contacts, names and
 * the rest of the JSON.
 */
export const REGISTRATION_MAX_BODY_BYTES =
  REGISTRATION_MAX_PLAYERS * REGISTRATION_MAX_QUESTIONS * REGISTRATION_MAX_TEXT_ANSWER_LENGTH * 6 + 64 * 1024;

function parseIsoDate(value: string): [number, number, number] {
  const [year, month, day] = value.slice(0, 10).split('-').map(Number);
  return [year, month, day];
}

/** Whole years on `asOf` (both YYYY-MM-DD); a birthday counts on its own day. */
export function ageOn(dateOfBirth: string, asOf: string): number {
  const [birthYear, birthMonth, birthDay] = parseIsoDate(dateOfBirth);
  const [year, month, day] = parseIsoDate(asOf);
  const hadBirthday = month > birthMonth || (month === birthMonth && day >= birthDay);
  return year - birthYear - (hadBirthday ? 0 : 1);
}

/** Leagues whose inclusive age range holds the child's age; a null bound is open. */
export function eligibleLeagueIds<T extends AgeRange & { leagueId: string }>(
  dateOfBirth: string,
  asOf: string,
  leagues: T[],
): string[] {
  const age = ageOn(dateOfBirth, asOf);
  return leagues
    .filter(
      (league) =>
        (league.ageMin === null || age >= league.ageMin) &&
        (league.ageMax === null || age <= league.ageMax),
    )
    .map((league) => league.leagueId);
}

export function questionsForLeague(
  questions: RegistrationQuestion[],
  leagueId: string,
): RegistrationQuestion[] {
  return questions.filter((q) => q.leagueIds === null || q.leagueIds.includes(leagueId));
}

type AnswerCheck = { ok: true; value: RegistrationAnswer['value'] } | { ok: false; error: string } | { ok: true; skip: true };

function checkOne(question: RegistrationQuestion, input: unknown): AnswerCheck {
  const missing = { ok: false, error: `Answer "${question.label}".` } as const;
  const badChoice = { ok: false, error: `Choose one of the listed options for "${question.label}".` } as const;
  const skipOrMissing = question.required ? missing : ({ ok: true, skip: true } as const);

  switch (question.kind) {
    case 'short_text':
    case 'long_text': {
      if (input === undefined || input === null) return skipOrMissing;
      if (typeof input !== 'string') return missing;
      const text = input.trim();
      if (text === '') return skipOrMissing;
      if (text.length > REGISTRATION_MAX_TEXT_ANSWER_LENGTH) return missing;
      return { ok: true, value: text };
    }
    case 'single_choice': {
      if (input === undefined || input === null || input === '') return skipOrMissing;
      if (typeof input !== 'string' || !question.options.includes(input)) return badChoice;
      return { ok: true, value: input };
    }
    case 'multi_choice': {
      if (input === undefined || input === null) return skipOrMissing;
      if (!Array.isArray(input)) return badChoice;
      if (input.length === 0) return skipOrMissing;
      const chosen = input.filter((v): v is string => typeof v === 'string');
      if (chosen.length !== input.length || !chosen.every((v) => question.options.includes(v))) {
        return badChoice;
      }
      return { ok: true, value: question.options.filter((o) => chosen.includes(o)) };
    }
    case 'yes_no': {
      if (input === undefined || input === null) return skipOrMissing;
      if (typeof input !== 'boolean') return missing;
      return { ok: true, value: input };
    }
  }
}

/**
 * Validates raw answers (keyed by question id) against the questions asked.
 * Answers to unknown questions are ignored; each stored answer keeps the label
 * it was answered under.
 */
export function checkAnswers(
  questions: RegistrationQuestion[],
  raw: Record<string, unknown>,
): { ok: true; answers: RegistrationAnswer[] } | { ok: false; error: string } {
  const answers: RegistrationAnswer[] = [];
  for (const question of questions) {
    const result = checkOne(question, raw[question.id]);
    if (!result.ok) return { ok: false, error: result.error };
    if ('skip' in result) continue;
    answers.push({ questionId: question.id, label: question.label, value: result.value });
  }
  return { ok: true, answers };
}

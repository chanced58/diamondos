import { z } from 'zod';
import {
  GOAL_CATEGORIES,
  GOAL_STAT_METRICS,
  GOAL_STATUSES,
  NOTE_MAX_LENGTH,
  type GoalMetricKey,
} from '../constants/player-goals';

const uuid = z.string().uuid();
const categoryKeys = GOAL_CATEGORIES.map((category) => category.key) as [
  (typeof GOAL_CATEGORIES)[number]['key'],
  ...(typeof GOAL_CATEGORIES)[number]['key'][],
];
const metricKeys = GOAL_STAT_METRICS.map((metric) => metric.key) as [GoalMetricKey, ...GoalMetricKey[]];

const categorySchema = z.enum(categoryKeys);
const metricSchema = z.enum(metricKeys);
const statusSchema = z.enum(GOAL_STATUSES);
const titleSchema = z.string().trim().min(1, 'Give the goal a title.').max(120);
const detailsSchema = z.string().max(1000).nullable();
const dateOnlySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD.')
  .refine((value) => {
    const [year, month, day] = value.split('-').map(Number) as [number, number, number];
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  }, 'Use YYYY-MM-DD.');

const noteBodySchema = z
  .string()
  .refine((body) => body.trim().length > 0, 'Write a note first.')
  .refine((body) => body.length <= NOTE_MAX_LENGTH, `Notes are at most ${NOTE_MAX_LENGTH} characters.`);

function metricMatchesTarget(value: { metric?: unknown; targetValue?: unknown }): boolean {
  return (value.metric === undefined || value.metric === null) ===
    (value.targetValue === undefined || value.targetValue === null);
}
const METRIC_TARGET_MESSAGE = 'A stat goal needs both a stat and a target.';

// ---------------------------------------------------------------- inputs

export const developmentQuerySchema = z.object({
  teamId: uuid,
  playerId: uuid,
  seasonId: uuid.optional(),
});

export const createSeasonGoalSchema = z
  .object({
    teamId: uuid,
    playerId: uuid,
    seasonId: uuid,
    title: titleSchema,
    details: detailsSchema.optional(),
    category: categorySchema,
    metric: metricSchema.nullable().optional(),
    targetValue: z.number().finite().nullable().optional(),
  })
  .refine(metricMatchesTarget, { message: METRIC_TARGET_MESSAGE, path: ['targetValue'] });

export const updateSeasonGoalSchema = z
  .object({
    teamId: uuid,
    playerId: uuid,
    goalId: uuid,
    expectedUpdatedAt: z.string().min(1),
    title: titleSchema.optional(),
    details: detailsSchema.optional(),
    category: categorySchema.optional(),
    metric: metricSchema.nullable().optional(),
    targetValue: z.number().finite().nullable().optional(),
    status: statusSchema.optional(),
  })
  .refine(
    (value) =>
      (value.metric === undefined && value.targetValue === undefined) || metricMatchesTarget(value),
    { message: METRIC_TARGET_MESSAGE, path: ['targetValue'] },
  );

export const deleteSeasonGoalSchema = z.object({ teamId: uuid, playerId: uuid, goalId: uuid });
/** Undo of a season goal deleted within `GOAL_UNDO_WINDOW_MS`. */
export const restoreSeasonGoalSchema = deleteSeasonGoalSchema;

export const moveSeasonGoalSchema = z.object({
  teamId: uuid,
  playerId: uuid,
  goalId: uuid,
  direction: z.enum(['up', 'down']),
});

export const personalGoalsQuerySchema = z.object({ playerUserId: uuid });

export const createPersonalGoalSchema = z.object({
  playerUserId: uuid,
  title: titleSchema,
  details: detailsSchema.optional(),
  targetDate: dateOnlySchema.nullable().optional(),
});

export const updatePersonalGoalSchema = z.object({
  playerUserId: uuid,
  goalId: uuid,
  expectedUpdatedAt: z.string().min(1),
  title: titleSchema.optional(),
  details: detailsSchema.optional(),
  targetDate: dateOnlySchema.nullable().optional(),
  status: statusSchema.optional(),
});

export const deletePersonalGoalSchema = z.object({ playerUserId: uuid, goalId: uuid });
/** Undo of a personal goal deleted within `GOAL_UNDO_WINDOW_MS`. */
export const restorePersonalGoalSchema = deletePersonalGoalSchema;

export const setPersonalGoalsHiddenSchema = z.object({
  playerUserId: uuid,
  teamId: uuid,
  hidden: z.boolean(),
});

const sectionSchema = z.enum(['shared', 'coach']);

export const listNotesSchema = z.object({
  teamId: uuid,
  playerId: uuid,
  section: sectionSchema,
  /** `${createdAt}|${id}` of the last note of the previous page. */
  cursor: z.string().min(1).optional(),
});

export const createNoteSchema = z
  .object({
    teamId: uuid,
    playerId: uuid,
    section: sectionSchema,
    body: noteBodySchema,
    seasonGoalId: uuid.nullable().optional(),
    personalGoalId: uuid.nullable().optional(),
  })
  .refine((value) => !(value.seasonGoalId && value.personalGoalId), {
    message: 'A note can belong to one goal only.',
    path: ['personalGoalId'],
  });

export const updateNoteSchema = z.object({
  teamId: uuid,
  playerId: uuid,
  noteId: uuid,
  expectedUpdatedAt: z.string().min(1),
  body: noteBodySchema,
});

export const deleteNoteSchema = z.object({ teamId: uuid, playerId: uuid, noteId: uuid });

// ------------------------------------------------------------- responses

const progressSchema = z.object({
  current: z.number().nullable(),
  target: z.number(),
  fraction: z.number().nullable(),
  met: z.boolean(),
});

const seasonGoalSchema = z.object({
  id: uuid,
  title: z.string(),
  details: z.string().nullable(),
  category: categorySchema,
  metric: metricSchema.nullable(),
  targetValue: z.number().nullable(),
  status: statusSchema,
  createdByRole: z.enum(['coach', 'player']),
  createdByName: z.string().nullable(),
  updatedAt: z.string(),
  progress: progressSchema.nullable(),
  canEdit: z.boolean(),
  canDelete: z.boolean(),
});

const personalGoalSchema = z.object({
  id: uuid,
  title: z.string(),
  details: z.string().nullable(),
  targetDate: z.string().nullable(),
  status: statusSchema,
  updatedAt: z.string(),
  canEdit: z.boolean(),
});

export const noteSchema = z.object({
  id: uuid,
  section: sectionSchema,
  body: z.string(),
  authorName: z.string().nullable(),
  authorRole: z.string().nullable(),
  seasonGoalId: uuid.nullable(),
  personalGoalId: uuid.nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  canEdit: z.boolean(),
  canDelete: z.boolean(),
});

export const notesPageResponseSchema = z.object({
  notes: z.array(noteSchema),
  nextCursor: z.string().nullable(),
});

export const personalGoalsResponseSchema = z.object({
  state: z.enum(['shown', 'no_login', 'hidden']),
  goals: z.array(personalGoalSchema),
  canAdd: z.boolean(),
  canHide: z.boolean(),
  hidden: z.boolean(),
});

export const playerDevelopmentResponseSchema = z.object({
  player: z.object({
    id: uuid,
    firstName: z.string(),
    lastName: z.string(),
    userId: z.string().nullable(),
  }),
  seasons: z.array(z.object({ id: uuid, name: z.string(), isActive: z.boolean() })),
  seasonId: z.string().nullable(),
  seasonGoals: z.array(seasonGoalSchema),
  personalGoals: personalGoalsResponseSchema,
  sharedNotes: notesPageResponseSchema,
  coachNotes: notesPageResponseSchema.optional(),
  can: z.object({
    addSeasonGoal: z.boolean(),
    addSharedNote: z.boolean(),
    isCoach: z.boolean(),
  }),
});

const developmentPlayerSchema = z.object({
  teamId: uuid,
  teamName: z.string(),
  playerId: uuid,
  firstName: z.string(),
  lastName: z.string(),
  relation: z.enum(['self', 'child']),
});

/**
 * A login whose personal goals the actor may open although no team they share is on a plan with goals and
 * notes: personal goals follow the login's own teams (any of them with `player_development`), so they have
 * an entry of their own, with no season goals or notes.
 */
const personalGoalsPlayerSchema = z.object({
  userId: uuid,
  firstName: z.string(),
  lastName: z.string(),
  relation: z.enum(['self', 'child']),
});

export const developmentPlayersResponseSchema = z.object({
  players: z.array(developmentPlayerSchema),
  /** Optional: absent from web deploys before it; older apps ignore it (unknown keys are stripped). */
  personalGoalsOnly: z.array(personalGoalsPlayerSchema).optional(),
});

/** `GET /api/m/v1/players/:userId/personal-goals`: the login's goals, its teams with each one's hidden flag, and whether the caller may hide them. */
export const personalGoalsListResponseSchema = z.object({
  goals: z.array(personalGoalSchema),
  teams: z.array(z.object({ teamId: uuid, teamName: z.string(), hidden: z.boolean() })),
  canHide: z.boolean(),
});

export type SeasonGoal = z.infer<typeof seasonGoalSchema>;
export type PersonalGoal = z.infer<typeof personalGoalSchema>;
export type PlayerNote = z.infer<typeof noteSchema>;
export type NotesPage = z.infer<typeof notesPageResponseSchema>;
export type PlayerDevelopment = z.infer<typeof playerDevelopmentResponseSchema>;
export type DevelopmentPlayer = z.infer<typeof developmentPlayerSchema>;
export type PersonalGoalsPlayer = z.infer<typeof personalGoalsPlayerSchema>;
export type PersonalGoalsList = z.infer<typeof personalGoalsListResponseSchema>;

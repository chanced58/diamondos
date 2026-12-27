import { z } from 'zod';

/**
 * Contracts for the team-channel actions the web does with the service role
 * (`/api/m/v1/channels/:id`, `/api/m/v1/messages/:id`,
 * `/api/m/v1/teams/:teamId/channels|direct-messages|dm-candidates`). Sending a
 * message stays a direct insert under RLS, on the web and on phones.
 */

const uuid = (message: string) => z.string().uuid(message);

export const channelIdInputSchema = z.object({ channelId: uuid('Missing channel.') });
export type ChannelIdInput = z.input<typeof channelIdInputSchema>;

export const loadChannelInputSchema = channelIdInputSchema.extend({
  /** False from an app that marks the messages it shows itself; older ones count on opening. */
  markRead: z.boolean().default(true),
});
export type LoadChannelInput = z.input<typeof loadChannelInputSchema>;

export const messageIdInputSchema = z.object({ messageId: uuid('Missing message.') });
export type MessageIdInput = z.input<typeof messageIdInputSchema>;

/** Who joins a channel: everyone who joins the team, or only the people a coach adds. */
export const channelMembershipSchema = z.enum(['everyone', 'chosen']);
export type ChannelMembership = z.infer<typeof channelMembershipSchema>;

/** More people than a team has; a bound on one request. */
const MAX_CHANNEL_PEOPLE = 200;
const channelName = z.string().trim().min(1, 'Channel name is required.').max(80, 'Channel name is too long.');

/** Coaches create announcement and topic channels; direct channels come from starting a DM. */
export const createTeamChannelInputSchema = z.object({
  teamId: uuid('Missing team.'),
  channelType: z.enum(['announcement', 'topic']),
  name: channelName,
  description: z
    .string()
    .trim()
    .max(300, 'Description is too long.')
    .nullable()
    .optional()
    .transform((value) => (value ? value : null)),
  membership: channelMembershipSchema.default('everyone'),
  /** The people picked for a `chosen` channel; ignored for a whole-team one. */
  memberIds: z.array(uuid('Pick people from the list.')).max(MAX_CHANNEL_PEOPLE, 'Too many people at once.').default([]),
});
export type CreateTeamChannelInput = z.input<typeof createTeamChannelInputSchema>;

/** Only what changes: a field left out keeps its value, so two coaches editing don't undo each other. */
export const updateChannelInputSchema = channelIdInputSchema
  .extend({
    name: channelName.optional(),
    description: z
      .string()
      .trim()
      .max(300, 'Description is too long.')
      .nullable()
      .optional()
      .transform((value) => (value === '' ? null : value)),
    membership: channelMembershipSchema.optional(),
  })
  .refine((input) => input.name !== undefined || input.description !== undefined || input.membership !== undefined, {
    message: 'Nothing to change.',
  });
export type UpdateChannelInput = z.input<typeof updateChannelInputSchema>;

export const addChannelMembersInputSchema = channelIdInputSchema.extend({
  userIds: z
    .array(uuid('Pick people from the list.'))
    .min(1, 'Pick at least one person.')
    .max(MAX_CHANNEL_PEOPLE, 'Too many people at once.'),
});
export type AddChannelMembersInput = z.input<typeof addChannelMembersInputSchema>;

export const removeChannelMemberInputSchema = channelIdInputSchema.extend({ userId: uuid('Missing person.') });
export type RemoveChannelMemberInput = z.input<typeof removeChannelMemberInputSchema>;

export const channelCandidatesInputSchema = z.object({ teamId: uuid('Missing team.') });
export type ChannelCandidatesInput = z.input<typeof channelCandidatesInputSchema>;

export const channelPersonSchema = z.object({
  userId: z.string(),
  firstName: z.string(),
  lastName: z.string(),
  /** Their role on the team; null for a platform admin with no seat on it. */
  role: z.string().nullable(),
});
export type ChannelPerson = z.infer<typeof channelPersonSchema>;

export const managedChannelMemberSchema = channelPersonSchema.extend({
  isPlatformAdmin: z.boolean(),
  /** False for head coaches, athletic directors and platform admins, who are always included. */
  canRemove: z.boolean(),
});
export type ManagedChannelMember = z.infer<typeof managedChannelMemberSchema>;

export const channelMembersResponseSchema = z.object({
  channelId: z.string(),
  teamId: z.string(),
  channelType: z.enum(['announcement', 'topic']),
  name: z.string(),
  description: z.string().nullable(),
  membership: channelMembershipSchema,
  /** By last name. */
  members: z.array(managedChannelMemberSchema),
  /** Active team members not in the channel, by last name. */
  candidates: z.array(channelPersonSchema),
});
export type ChannelMembersResponse = z.infer<typeof channelMembersResponseSchema>;

export const channelCandidatesResponseSchema = z.object({
  teamId: z.string(),
  /** The team's active members, by last name. */
  people: z.array(channelPersonSchema),
});
export type ChannelCandidatesResponse = z.infer<typeof channelCandidatesResponseSchema>;

export const dmCandidatesInputSchema = z.object({ teamId: uuid('Missing team.') });
export type DmCandidatesInput = z.input<typeof dmCandidatesInputSchema>;

export const startDirectMessageInputSchema = z.object({
  teamId: uuid('Missing team.'),
  targetUserId: uuid('Pick someone to message.'),
});
export type StartDirectMessageInput = z.input<typeof startDirectMessageInputSchema>;

export const channelDetailResponseSchema = z.object({
  channel: z.object({
    id: z.string(),
    teamId: z.string(),
    channelType: z.enum(['announcement', 'topic', 'direct']),
    /** A DM's is the other person's name. */
    displayName: z.string(),
    description: z.string().nullable(),
  }),
  canPost: z.boolean(),
  /** Coaches delete any message and non-DM channels; everyone else their own messages. */
  isCoach: z.boolean(),
  canDeleteChannel: z.boolean(),
  /** Coaches in a channel that isn't a DM; absent from older web deploys. */
  canManageMembers: z.boolean().optional(),
  /** Active team roles by user id, for the role badges beside names. */
  memberRoles: z.record(z.string(), z.string()),
});
export type ChannelDetailResponse = z.infer<typeof channelDetailResponseSchema>;

export const dmCandidateSchema = z.object({
  userId: z.string(),
  firstName: z.string(),
  lastName: z.string(),
  role: z.string(),
});
export type DmCandidate = z.infer<typeof dmCandidateSchema>;

export const dmCandidatesResponseSchema = z.object({
  teamId: z.string(),
  /** Active team members you can message, by last name. */
  people: z.array(dmCandidateSchema),
});
export type DmCandidatesResponse = z.infer<typeof dmCandidatesResponseSchema>;

import type { ChannelMembership } from '../validation/team-messaging';

/** What the web and mobile channel member screens say, so they say the same. */
export const CHANNEL_MEMBERSHIP_OPTIONS: { value: ChannelMembership; label: string; hint: string }[] = [
  { value: 'everyone', label: 'Whole team', hint: 'People who join the team are added automatically.' },
  { value: 'chosen', label: 'Chosen people', hint: 'Only people a coach adds.' },
];
export const CHANNEL_ALWAYS_INCLUDED = 'Head coaches and athletic directors are always included.';
export const CHANNEL_ADD_NOTE = "They'll be able to read this channel's earlier messages.";
export const CHANNEL_WHOLE_TEAM_CONFIRM =
  "Everyone on the team will be added and can read this channel's earlier messages. Anyone you removed will be added back.";
export const channelRemoveConfirm = (person: string, channel: string) =>
  `Remove ${person} from ${channel}? They won't be able to read or post here.`;

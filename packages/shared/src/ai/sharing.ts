const CLAUDE = 'Anthropic (Claude)';

// List actual recipients for each feature, including any fallback provider.
// Keep older mobile clients on the recipients they disclosed when changing routing.
const sharing = {
  plan: {
    providers: [CLAUDE],
    purpose: 'draft this practice',
    data: 'your prompt, practice length, player count, field spaces and drill catalog',
  },
  summary: {
    providers: [CLAUDE],
    purpose: 'summarize this practice',
    data: 'team and practice details, player names, IDs, jersey numbers, attendance and notes, including coach-only and individual notes',
  },
  scouting: {
    providers: [CLAUDE],
    purpose: 'generate this scouting card',
    data: 'opponent details, player names and IDs, game statistics, tendencies, likely pitchers and scouting notes',
  },
  drills: {
    providers: [CLAUDE],
    purpose: 'recommend drills',
    data: 'the player’s name, age level, position, handedness, statistics, training priorities, coach notes and your drill catalog',
  },
} as const;

export type AiSharingTool = keyof typeof sharing;

export const AI_PROVIDER_NAMES = [...new Set(Object.values(sharing).flatMap((tool) => tool.providers))];

export function aiSharingNotice(tool: AiSharingTool) {
  const { providers, purpose, data } = sharing[tool];
  return {
    title: `Share with ${providers.join(', ')}?`,
    message: `To ${purpose}, InningLink will send ${data}.\n\nContinue only if you have permission to share this information. Leave out medical or other sensitive details.`,
  };
}

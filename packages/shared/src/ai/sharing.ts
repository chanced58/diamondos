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
    data: 'team and practice details, player names, IDs, jersey numbers, attendance, coach-only and individual assessments, and notes players wrote about themselves',
  },
  scouting: {
    providers: [CLAUDE],
    purpose: 'generate this scouting card',
    data: 'the names of all active primary and secondary pitchers on your team, the opponent’s team name and city, and opposing players’ names, IDs, positions, batting side, batting and pitching statistics and pitch tendencies',
  },
  drills: {
    providers: [CLAUDE],
    purpose: 'recommend drills',
    data: 'the player’s name, position, handedness, statistics, training priorities and a filtered list of drills',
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

import { Alert } from 'react-native';

const disclosures = {
  plan: 'To draft this practice, InningLink will send your prompt, practice length, player count, field spaces and drill catalog to Anthropic (Claude).',
  summary: 'To summarize this practice, InningLink will send team and practice details, player names, IDs, jersey numbers, attendance and notes, including coach-only and individual notes, to Anthropic (Claude).',
  scouting: 'To generate this card, InningLink will send opponent details, player names and IDs, game statistics, tendencies, likely pitchers and scouting notes to Anthropic (Claude).',
};

export function confirmAiSharing(tool: keyof typeof disclosures, onConfirm: () => void) {
  Alert.alert(
    'Share with Anthropic?',
    `${disclosures[tool]}\n\nContinue only if you have permission to share this information. Leave out medical or other sensitive details.`,
    [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Share and generate', onPress: onConfirm },
    ],
  );
}

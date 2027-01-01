import { Alert } from 'react-native';
import { aiSharingNotice, type AiSharingTool } from '@baseball/shared';

export function confirmAiSharing(tool: AiSharingTool, onConfirm: () => void) {
  const { title, message } = aiSharingNotice(tool);
  Alert.alert(title, message, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Share and generate', onPress: onConfirm },
  ]);
}

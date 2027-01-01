import { aiSharingNotice, type AiSharingTool } from '@baseball/shared';

export function confirmAiSharing(tool: AiSharingTool): boolean {
  const { title, message } = aiSharingNotice(tool);
  return window.confirm(`${title}\n\n${message}`);
}

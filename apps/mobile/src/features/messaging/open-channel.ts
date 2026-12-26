/**
 * The team channel whose conversation is on screen, or null. Kept outside React
 * because the notification handler runs outside it: a push for the open
 * conversation shows no banner, and messages arriving in it are read at once.
 */
let openChannelId: string | null = null;

export function setOpenChannel(channelId: string | null): void {
  openChannelId = channelId;
}

export function getOpenChannel(): string | null {
  return openChannelId;
}

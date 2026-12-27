/**
 * The team channel whose conversation is on screen, or null. Kept outside React
 * because the notification handler runs outside it: a push for the open
 * conversation shows no banner, and the badges leave it out.
 */
let openChannelId: string | null = null;
const listeners = new Set<() => void>();

export function setOpenChannel(channelId: string | null): void {
  openChannelId = channelId;
  listeners.forEach((listener) => listener());
}

export function getOpenChannel(): string | null {
  return openChannelId;
}

export function subscribeOpenChannel(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

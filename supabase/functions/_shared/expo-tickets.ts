/**
 * Reads Expo's answer to a push request. A 200 only means Expo took the
 * request: each message has its own ticket, in the order sent, and a ticket
 * can be an error. Ticket messages can contain push tokens, so only their
 * error codes are kept.
 */
export interface ExpoTicketResult {
  /** Tokens whose message Expo accepted. */
  sent: string[];
  /** Tokens of devices that no longer have the app; safe to delete. */
  unregistered: string[];
  /** Every other failure, counted by error code. */
  errorCounts: Record<string, number>;
}

const MAX_CODE_LENGTH = 64;

export function readExpoTickets(tokens: string[], body: unknown): ExpoTicketResult {
  const data = (body as { data?: unknown } | null)?.data;
  const tickets: unknown[] = Array.isArray(data) ? data : [];
  const result: ExpoTicketResult = { sent: [], unregistered: [], errorCounts: {} };

  tokens.forEach((token, index) => {
    const code = ticketErrorCode(tickets[index]);
    if (code === null) result.sent.push(token);
    else if (code === 'DeviceNotRegistered') result.unregistered.push(token);
    else result.errorCounts[code] = (result.errorCounts[code] ?? 0) + 1;
  });
  return result;
}

/** The ticket's error code, or null when Expo accepted the message. */
function ticketErrorCode(ticket: unknown): string | null {
  if (!ticket || typeof ticket !== 'object') return 'MissingTicket';
  const { status, id, details } = ticket as {
    status?: unknown;
    id?: unknown;
    details?: { error?: unknown } | null;
  };
  // An accepted message always has a ticket id, and only an error ticket's code counts.
  if (status === 'ok' && typeof id === 'string' && id) return null;
  if (status !== 'error') return 'MalformedTicket';
  const code = details?.error;
  return typeof code === 'string' && code ? code.slice(0, MAX_CODE_LENGTH) : 'UnknownError';
}

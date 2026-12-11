import { Resend } from 'resend';
import { escapeHtml } from '@/lib/email/escape-html';

export interface RegistrationConfirmationInput {
  to: string;
  replyTo: string;
  organizationName: string;
  seasonName: string;
  players: {
    playerName: string;
    leagueName: string;
    feeCents: number | null;
    paymentInstructions: string | null;
    waitlisted: boolean;
  }[];
}

export function formatFee(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

function statusLine(player: RegistrationConfirmationInput['players'][number]): string {
  if (player.waitlisted) return 'Waitlist: the league is full, and the organization will contact you if a spot opens.';
  return player.feeCents === null ? 'Fee: to be announced' : `Fee: ${formatFee(player.feeCents)}`;
}

/**
 * Emails the parent a summary of what they registered. Skipped without
 * `RESEND_API_KEY`; throws when the send fails, so the caller can report it.
 */
export async function sendRegistrationConfirmation(input: RegistrationConfirmationInput): Promise<void> {
  if (!process.env.RESEND_API_KEY) {
    console.warn('[registration] RESEND_API_KEY is not set — skipping confirmation email');
    return;
  }
  const total = input.players.reduce((sum, p) => sum + (p.waitlisted ? 0 : (p.feeCents ?? 0)), 0);
  const hasFees = input.players.some((p) => !p.waitlisted && p.feeCents !== null);
  const instructions = [...new Set(input.players.filter((p) => !p.waitlisted && p.paymentInstructions).map((p) => p.paymentInstructions as string))];
  const intro = `Thanks for registering with ${input.organizationName} for ${input.seasonName}. Your registration was received; the organization will confirm placement.`;

  const text = [
    intro,
    '',
    ...input.players.map((p) => `${p.playerName} — ${p.leagueName}\n  ${statusLine(p)}`),
    ...(hasFees ? ['', `Total due: ${formatFee(total)}`] : []),
    ...(instructions.length > 0 ? ['', 'How to pay:', ...instructions] : []),
    '',
    `Questions? Reply to this email to reach ${input.organizationName}.`,
  ].join('\n');

  const html = `
    <div style="font-family:sans-serif;font-size:14px">
      <p>${escapeHtml(intro)}</p>
      <ul>
        ${input.players
          .map(
            (p) =>
              `<li><strong>${escapeHtml(p.playerName)}</strong> — ${escapeHtml(p.leagueName)}<br/>${escapeHtml(statusLine(p))}</li>`,
          )
          .join('')}
      </ul>
      ${hasFees ? `<p><strong>Total due: ${escapeHtml(formatFee(total))}</strong></p>` : ''}
      ${
        instructions.length > 0
          ? `<p>How to pay:</p>${instructions.map((i) => `<p style="white-space:pre-wrap">${escapeHtml(i)}</p>`).join('')}`
          : ''
      }
      <p>Questions? Reply to this email to reach ${escapeHtml(input.organizationName)}.</p>
    </div>
  `;

  const resend = new Resend(process.env.RESEND_API_KEY);
  const { error } = await resend.emails.send({
    from: 'DiamondOS <noreply@diamondos.app>',
    to: input.to,
    replyTo: input.replyTo,
    subject: `${input.organizationName}: registration received for ${input.seasonName}`,
    text,
    html,
  });
  if (error) throw new Error(`Resend send failed: ${error.message}`);
}

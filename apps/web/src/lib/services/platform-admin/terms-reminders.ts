import 'server-only';
import type { SupabaseClient, User } from '@supabase/supabase-js';
import { Resend } from 'resend';
import { z } from 'zod';
import { TERMS_URL, TERMS_VERSION } from '@baseball/shared/src/terms';
import { hasAcceptedTerms } from '@baseball/database/src/terms';

export const reminderSubject = 'Please review the InningLink Terms of Use';
export const reminderText = [
  'Please review and accept the InningLink Terms of Use to continue using your account on the app and website.',
  TERMS_URL,
  'Sign in with the same account you use in InningLink. Read the terms, check the box if you agree, and choose “Accept and continue.” If you’re a minor, review the terms with your parent or legal guardian first.',
  'Already signed in on your phone? Return to the app after accepting. Tap “Check again” or reopen InningLink. You only need to accept once per account for this version.',
  'If you already accepted, no further action is needed. For help, contact chance@inninglink.com.',
].join('\n\n');

const pageSize = 25;
const address = z.string().email();
const recipientSchema = z.object({
  id: z.string().uuid(),
  email: address,
  version: z.literal(TERMS_VERSION),
});

function eligible(user: User): user is User & { email: string } {
  return !!user.email_confirmed_at && !!user.last_sign_in_at && !user.is_anonymous && !user.deleted_at
    && (!user.banned_until || Date.parse(user.banned_until) <= Date.now())
    && address.safeParse(user.email).success;
}

// Page by auth account, not roster or team. One person can belong to many teams.
export async function reminderPage(db: SupabaseClient, page: number) {
  const { data, error } = await db.auth.admin.listUsers({ page, perPage: pageSize });
  if (error) throw error;
  const accounts = data.users.filter(eligible);
  const accepted = new Set<string>();
  if (accounts.length) {
    const result = await db.from('terms_acceptances').select('user_id')
      .eq('version', TERMS_VERSION).in('user_id', accounts.map((user) => user.id));
    if (result.error || !result.data) throw result.error ?? new Error('Missing terms receipts');
    for (const row of result.data) accepted.add(row.user_id);
  }
  return {
    recipients: accounts.filter((user) => !accepted.has(user.id)).map(({ id, email }) => ({ id, email })),
    accepted: accepted.size,
    ineligible: data.users.length - accounts.length,
    hasNext: !!data.nextPage || data.total > page * pageSize,
  };
}

export type ReminderResult = 'queued' | 'accepted' | 'changed' | 'unavailable' | 'failed';

export async function sendReminder(db: SupabaseClient, input: unknown): Promise<ReminderResult> {
  const parsed = recipientSchema.safeParse(input);
  if (!parsed.success) return 'changed';
  if (!process.env.RESEND_API_KEY) return 'unavailable';

  // Never trust a profile address or the submitted address as the recipient.
  // An account could have changed or accepted since the admin saw the list.
  const { data, error } = await db.auth.admin.getUserById(parsed.data.id);
  if (error) throw error;
  const user = data.user;
  if (!user || !eligible(user) || user.id !== parsed.data.id || user.email !== parsed.data.email) return 'changed';
  if (await hasAcceptedTerms(db, user.id)) return 'accepted';

  const { data: queued, error: providerError } = await new Resend(process.env.RESEND_API_KEY).emails.send({
    from: 'InningLink <noreply@diamondos.app>',
    replyTo: 'chance@inninglink.com',
    to: user.email,
    subject: reminderSubject,
    text: reminderText,
  }, { idempotencyKey: `terms/${TERMS_VERSION}/${user.id}` });
  if (providerError || !queued?.id) {
    console.error('[terms] Reminder provider rejected request', providerError?.name);
    return 'failed';
  }
  return 'queued';
}

'use server';

import { hasAcceptedTerms } from '@baseball/database/src/terms';
import { sendReminder, type ReminderResult } from '@/lib/services/platform-admin/terms-reminders';
import { requirePlatformAdmin } from '../require-platform-admin';

export async function emailTermsReminder(input: unknown): Promise<ReminderResult> {
  try {
    const admin = await requirePlatformAdmin();
    if ('error' in admin || !await hasAcceptedTerms(admin.supabase, admin.user.id)) return 'unavailable';
    return await sendReminder(admin.supabase, input);
  } catch (error) {
    console.error('[terms] Could not verify or queue a reminder', error instanceof Error ? error.name : 'Unknown error');
    return 'failed';
  }
}

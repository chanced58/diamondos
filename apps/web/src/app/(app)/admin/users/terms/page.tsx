import Link from 'next/link';
import { redirect } from 'next/navigation';
import { TERMS_VERSION } from '@baseball/shared/src/terms';
import { reminderPage, reminderSubject, reminderText } from '@/lib/services/platform-admin/terms-reminders';
import { requirePlatformAdmin } from '../require-platform-admin';
import { ReminderList } from './ReminderList';

export const metadata = { title: 'Terms reminders' };

export default async function TermsRemindersPage({ searchParams }: { searchParams: { page?: string } }) {
  const admin = await requirePlatformAdmin();
  if ('error' in admin) redirect('/admin');
  const requested = Number(searchParams.page);
  const page = Number.isSafeInteger(requested) && requested > 0 && requested <= 100000 ? requested : 1;
  const list = await reminderPage(admin.supabase, page).catch((error) => {
    console.error('[terms] Could not verify reminder list', error instanceof Error ? error.name : 'Unknown error');
    return null;
  });

  return (
    <main className="mx-auto max-w-3xl space-y-5 px-4 py-6">
      <Link href="/admin/users" className="text-sm text-brand-700 underline">← All users</Link>
      <h1 className="text-2xl font-bold">Terms of Use reminders</h1>
      <p>
        Email people who have signed in before and still need to accept the <Link className="underline" href="/terms">terms dated {TERMS_VERSION}</Link>.
        Each person gets a separate email at their verified sign-in address.
      </p>
      <details className="rounded-xl border p-4">
        <summary className="cursor-pointer font-semibold">Preview reminder email</summary>
        <h2 className="mt-4 font-semibold">{reminderSubject}</h2>
        <p className="mt-3 whitespace-pre-line text-sm leading-6">{reminderText}</p>
      </details>
      {!list ? (
        <p role="alert">We couldn’t verify who needs a reminder. Reload this page to try again.</p>
      ) : (
        <>
          <section aria-label="Accounts on this page">
            <h2 className="font-semibold">Accounts on page {page}</h2>
            <p className="mt-1 text-sm">{list.recipients.length} pending · {list.accepted} accepted · {list.ineligible} ineligible for reminders</p>
          </section>
          <ReminderList key={page} recipients={list.recipients} configured={!!process.env.RESEND_API_KEY} />
          <nav aria-label="Account pages" className="flex gap-5 font-semibold text-brand-700">
            {page > 1 && <Link href={`?page=${page - 1}`}>← Previous page</Link>}
            {list.hasNext && <Link href={`?page=${page + 1}`}>Next page →</Link>}
          </nav>
        </>
      )}
    </main>
  );
}

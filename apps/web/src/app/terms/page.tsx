import type { Metadata } from 'next';
import Link from 'next/link';
import { TERMS_CONFIRMATION, TERMS_SECTIONS, TERMS_VERSION } from '@baseball/shared/src/terms';
import { hasAcceptedTerms } from '@baseball/database/src/terms';
import { BrandMark } from '@/components/ui/BrandMark';
import { createServerClient } from '@/lib/supabase/server';
import { safeNextPath } from '@/lib/auth/safe-next-path';
import { isAppPath } from '@/lib/app-paths';
import { acceptTerms, declineTerms } from './actions';
import styles from '../privacy/privacy.module.css';

export const metadata: Metadata = { title: 'Terms of Use' };

export default async function TermsPage({ searchParams }: {
  searchParams: { next?: string; retry?: string; signOutFailed?: string };
}) {
  const db = createServerClient();
  const { data: { user } } = await db.auth.getUser();
  let accepted = false;
  let checkFailed = false;
  if (user) {
    try {
      accepted = await hasAcceptedTerms(db, user.id);
    } catch (error) {
      console.error('[terms] Could not read receipt', error);
      checkFailed = true;
    }
  }
  // A direct visit (including an email reminder) should show confirmation
  // here. Only a protected page that interrupted the user needs to resume.
  const requested = safeNextPath(searchParams.next, '/terms');
  const next = isAppPath(new URL(requested, 'https://www.inninglink.com').pathname) ? requested : '/terms';
  return (
    <div className={styles.page}>
      <header>
        <Link href="/" className={styles.brand}>
          <BrandMark size={32} />
          <span className="display">InningLink</span>
        </Link>
      </header>
      <main>
        <p className="eyebrow">Version {TERMS_VERSION}</p>
        <h1 className="display">Terms of Use</h1>
        {!user ? (
          <div className={styles.choices}>
            <h2>Using InningLink on your phone?</h2>
            <p>Sign in with the same account you use in the app. Accepting here also covers that account on your phone.</p>
            <p><Link href="/login?redirectTo=%2Fterms">Sign in to review and accept</Link></p>
          </div>
        ) : accepted ? (
          <div className={styles.choices} role="status">
            <h2>You’ve accepted this version</h2>
            <p>Your agreement for <strong>{user.email}</strong> applies on the website and in the app.</p>
            <p>Return to InningLink on your phone. If you still see a reminder, reopen the app and try again.</p>
            <p><Link href="/dashboard">Continue on the website</Link></p>
          </div>
        ) : (
          <div className={styles.choices}>
            <h2>Review required</h2>
            <p>Review the terms below to continue as <strong>{user.email}</strong>. You only need to accept once for the app and website.</p>
            <p>Already agreed on another device? <a href={next}>Check again</a></p>
          </div>
        )}
        {TERMS_SECTIONS.map(({ heading, paragraphs }) => (
          <section key={heading}>
            <h2>{heading}</h2>
            {paragraphs.map((text) => <p key={text}>{text}</p>)}
          </section>
        ))}
        <p className="mt-5"><Link href="/privacy" target="_blank" rel="noopener noreferrer">Read the Privacy Policy</Link></p>
        {user && !accepted && (
          <section className={styles.choices} aria-label="Terms decision">
            {searchParams.signOutFailed && <p role="alert">We couldn’t sign you out. Please try signing out again.</p>}
            {checkFailed ? (
              <p role="alert">We couldn’t verify your acceptance. <a href={'/terms?' + new URLSearchParams({ next })}>Try again</a></p>
            ) : (
              <form action={acceptTerms}>
                {searchParams.retry && <p role="alert">Your acceptance was not saved. Check the account and version above and try again.</p>}
                <input type="hidden" name="account" value={user.id} />
                <input type="hidden" name="version" value={TERMS_VERSION} />
                <input type="hidden" name="next" value={next} />
                <label className="flex items-start gap-3">
                  <input className="mt-1 h-5 w-5 shrink-0" name="agree" type="checkbox" value="yes" required />
                  {TERMS_CONFIRMATION}
                </label>
                <button className="btn btn-turf mt-4" type="submit">Accept and continue</button>
              </form>
            )}
            <form className="mt-3" action={declineTerms}>
              <button type="submit" className="underline">Decline and sign out</button>
            </form>
          </section>
        )}
      </main>
    </div>
  );
}

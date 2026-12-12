import type { JSX } from 'react';

/** "Register for <season>" shown on the organization and league homes while a period is open. */
export function RegisterBanner({ href, seasonName }: { href: string; seasonName: string }): JSX.Element {
  return (
    <a
      href={href}
      className="flex items-center justify-between gap-3 rounded-xl border border-brand-200 bg-brand-50 p-4 font-semibold text-brand-700 shadow-sm transition hover:border-brand-300"
    >
      <span>Register for {seasonName}</span>
      <span aria-hidden="true">→</span>
    </a>
  );
}

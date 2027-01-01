import type { JSX } from 'react';
import Link from 'next/link';
import { BrandMark } from '@/components/ui/BrandMark';

/** The sticky top bar of the public marketing pages (pricing, contact). */
export function PublicNav({ isLoggedIn }: { isLoggedIn: boolean }): JSX.Element {
  return (
    <nav
      style={{
        position: 'sticky',
        top: 0,
        zIndex: 50,
        background: 'rgb(var(--dos-app-surface) / .85)',
        backdropFilter: 'saturate(1.2) blur(10px)',
        borderBottom: '1px solid var(--app-border)',
      }}
    >
      <div
        style={{
          maxWidth: 1100,
          margin: '0 auto',
          padding: '14px 24px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
        }}
      >
        <Link href="/" style={{ display: 'flex', alignItems: 'center', gap: 10, textDecoration: 'none', color: 'var(--app-fg)' }}>
          <BrandMark size={32} />
          <span className="display" style={{ fontSize: 20, letterSpacing: '-0.01em' }}>InningLink</span>
        </Link>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          <Link href="/pricing" className="btn btn-ghost btn-sm">Pricing</Link>
          <Link href="/leagues" className="btn btn-ghost btn-sm">Leagues</Link>
          <Link href={isLoggedIn ? '/dashboard' : '/login'} className="btn btn-ghost btn-sm">
            {isLoggedIn ? 'Dashboard' : 'Sign in'}
          </Link>
          {!isLoggedIn && (
            <Link href="/contact" className="btn btn-turf btn-sm">Contact us</Link>
          )}
        </div>
      </div>
    </nav>
  );
}

export function PublicFooter(): JSX.Element {
  return (
    <footer style={{ marginTop: 'auto', borderTop: '1px solid var(--app-border)', background: 'var(--app-surface)' }}>
      <div
        style={{
          maxWidth: 1100,
          margin: '0 auto',
          padding: '20px 24px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          fontSize: 12,
          color: 'var(--app-fg-subtle)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <BrandMark size={20} />
          <span>InningLink</span>
        </div>
        <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          <Link href="/pricing" style={{ color: 'inherit' }}>Pricing</Link>
          <Link href="/contact" style={{ color: 'inherit' }}>Contact</Link>
          <Link href="/privacy" style={{ color: 'var(--app-fg-muted)' }}>Privacy</Link>
          <Link href="/terms" style={{ color: 'var(--app-fg-muted)' }}>Terms of Use</Link>
          <span>&copy; {new Date().getFullYear()}</span>
        </div>
      </div>
    </footer>
  );
}

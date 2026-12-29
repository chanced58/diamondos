import type { JSX, ReactNode } from 'react';
import type { Metadata, Viewport } from 'next';
import { Inter } from 'next/font/google';
import './globals.css';
import {
  AppearanceBootstrap,
  ThemeProvider,
} from '@/components/providers/ThemeProvider';
import { PublicThemeToggle } from '@/components/theme/PublicThemeToggle';
import {
  SidebarBootstrap,
  SidebarProvider,
} from '@/components/providers/SidebarProvider';

const inter = Inter({ subsets: ['latin'] });

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
};

export const metadata: Metadata = {
  title: {
    default: 'InningLink',
    template: '%s | InningLink',
  },
  description: 'Coaching platform for roster management, scorekeeping, and team communication.',
  manifest: '/manifest.json',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'InningLink',
  },
  formatDetection: {
    telephone: false,
  },
};

export default function RootLayout({ children }: { children: ReactNode }): JSX.Element {
  // data-theme="light" is the no-JS default; AppearanceBootstrap replaces it with
  // the visitor's theme before first paint.
  return (
    <html
      lang="en"
      data-theme="light"
      data-density="comfortable"
      data-motion="on"
      data-tone="editorial"
      data-sidebar="expanded"
      suppressHydrationWarning
    >
      <head>
        <link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />
        {/* Also creates the theme-color meta for the applied theme (kept current by
            ThemeProvider). Don't render that meta here or in `viewport`: hydration
            would add a second one in Dark and Dugout. */}
        <AppearanceBootstrap />
        <SidebarBootstrap />
      </head>
      <body className={inter.className}>
        <ThemeProvider>
          <SidebarProvider>{children}</SidebarProvider>
          <PublicThemeToggle />
        </ThemeProvider>
      </body>
    </html>
  );
}

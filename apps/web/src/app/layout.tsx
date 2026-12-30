import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { Toaster } from 'sonner';
import { SessionWatcher } from '@/components/session-watcher';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'TenantForge', template: '%s · TenantForge' },
  description: 'A multi-tenant B2B SaaS core',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className="font-sans">
      <body className="min-h-svh antialiased">
        {children}
        {/* Before the watcher, whose first message would otherwise come too early. */}
        <Toaster position="bottom-right" closeButton />
        <SessionWatcher />
      </body>
    </html>
  );
}
